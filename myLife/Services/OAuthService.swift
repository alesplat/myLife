import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

public enum OAuthError: LocalizedError {
    case missingClientId(String)
    case cancelled
    case invalidCallback
    case authExpired(String)
    case network(String)

    public var errorDescription: String? {
        switch self {
        case .missingClientId(let msg): return msg
        case .cancelled: return "Accesso annullato."
        case .invalidCallback: return "Risposta OAuth non valida."
        case .authExpired(let msg): return msg
        case .network(let msg): return msg
        }
    }
}

/// Native iOS OAuth 2.0 + PKCE manager using ASWebAuthenticationSession for Google and Microsoft.
@MainActor
public final class OAuthService: NSObject, ASWebAuthenticationPresentationContextProviding {
    public static let shared = OAuthService()

    private let googleScopes = "openid email profile https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.readonly"
    private let msScopes = "openid profile email offline_access User.Read Calendars.Read"

    private var activeSession: ASWebAuthenticationSession?

    private override init() {
        super.init()
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let keyWindow = scenes.flatMap({ $0.windows }).first(where: { $0.isKeyWindow }) {
            return keyWindow
        }
        if let firstScene = scenes.first {
            return ASPresentationAnchor(windowScene: firstScene)
        }
        return ASPresentationAnchor()
    }

    public func currentAuthStatus() -> AuthStatus {
        let g = LocalStore.shared.loadToken(provider: "google")
        let m = LocalStore.shared.loadToken(provider: "microsoft")
        return AuthStatus(
            google: g.map { ProviderAccount(connected: true, email: $0.email, name: $0.name, avatarUrl: $0.avatarUrl) } ?? .disconnected,
            microsoft: m.map { ProviderAccount(connected: true, email: $0.email, name: $0.name, avatarUrl: $0.avatarUrl) } ?? .disconnected
        )
    }

    public func logout(provider: String) {
        LocalStore.shared.deleteToken(provider: provider)
    }

    // MARK: - Google Login (PKCE via ASWebAuthenticationSession)

    public func loginGoogle(config: OAuthConfig) async throws -> StoredToken {
        let clientId = config.googleClientId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clientId.isEmpty else {
            throw OAuthError.missingClientId("Inserisci il Google OAuth Client ID nelle Impostazioni.")
        }

        let codeVerifier = Self.randomBase64URL(byteCount: 48)
        let codeChallenge = Self.sha256Base64URL(codeVerifier)
        let state = "g_\(Self.randomBase64URL(byteCount: 16))"

        // If the clientId is a Google iOS client ID, use its reversed scheme; otherwise use customRedirectScheme
        let callbackScheme: String
        let redirectUri: String
        if let reversed = Self.reversedGoogleScheme(from: clientId) {
            callbackScheme = reversed
            redirectUri = "\(reversed):/oauth2redirect"
        } else {
            callbackScheme = config.customRedirectScheme.isEmpty ? "mylife" : config.customRedirectScheme
            redirectUri = "\(callbackScheme)://oauth/google"
        }

        var comps = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        comps.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectUri),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: googleScopes),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "access_type", value: "offline"),
            URLQueryItem(name: "prompt", value: "consent select_account"),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
            URLQueryItem(name: "code_challenge_method", value: "S256")
        ]

        let callbackURL = try await startWebAuth(url: comps.url!, callbackScheme: callbackScheme)
        let queryItems = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let err = queryItems.first(where: { $0.name == "error" })?.value {
            throw OAuthError.network("Accesso Google negato: \(err)")
        }
        guard queryItems.first(where: { $0.name == "state" })?.value == state,
              let code = queryItems.first(where: { $0.name == "code" })?.value else {
            throw OAuthError.invalidCallback
        }

        var token = try await exchangeGoogleCode(
            code: code,
            clientId: clientId,
            redirectUri: redirectUri,
            codeVerifier: codeVerifier,
            workerUrl: config.oauthWorkerUrl
        )

        if let profile = try? await fetchGoogleProfile(accessToken: token.accessToken) {
            token.email = profile.email
            token.name = profile.name
            token.avatarUrl = profile.picture
        }

        LocalStore.shared.saveToken(token, provider: "google")
        return token
    }

    public func ensureFreshGoogleToken(config: OAuthConfig, forceRefresh: Bool = false) async throws -> StoredToken {
        guard let session = LocalStore.shared.loadToken(provider: "google") else {
            throw OAuthError.authExpired("Sessione Google mancante. Accedi da Impostazioni.")
        }
        let now = Date().timeIntervalSince1970
        if !forceRefresh && now < session.expiresAt - 600 {
            return session
        }

        // 1. Native refresh token (iOS OAuth client)
        if let refreshToken = session.refreshToken, !refreshToken.isEmpty {
            if let refreshed = try? await refreshGoogleDirectly(refreshToken: refreshToken, clientId: config.googleClientId, existing: session) {
                LocalStore.shared.saveToken(refreshed, provider: "google")
                return refreshed
            }
        }

        // 2. Cloudflare Worker encrypted_session refresh (parity with web app)
        if let enc = session.encryptedSession, !enc.isEmpty, !config.oauthWorkerUrl.isEmpty {
            if let refreshed = try? await refreshGoogleViaWorker(workerUrl: config.oauthWorkerUrl, existing: session) {
                LocalStore.shared.saveToken(refreshed, provider: "google")
                return refreshed
            }
        }

        if !forceRefresh && now < session.expiresAt {
            return session
        }
        throw OAuthError.authExpired("Sessione Google scaduta. Riconnetti Google Drive.")
    }

    // MARK: - Microsoft Login (PKCE via ASWebAuthenticationSession)

    public func loginMicrosoft(config: OAuthConfig) async throws -> StoredToken {
        let clientId = config.microsoftClientId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clientId.isEmpty else {
            throw OAuthError.missingClientId("Inserisci il Microsoft Client ID nelle Impostazioni OAuth.")
        }

        let codeVerifier = Self.randomBase64URL(byteCount: 48)
        let codeChallenge = Self.sha256Base64URL(codeVerifier)
        let state = "ms_\(Self.randomBase64URL(byteCount: 16))"
        let scheme = config.customRedirectScheme.isEmpty ? "mylife" : config.customRedirectScheme
        let redirectUri = "\(scheme)://oauth/microsoft"

        var comps = URLComponents(string: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize")!
        comps.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectUri),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: msScopes),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "prompt", value: "select_account")
        ]

        let callbackURL = try await startWebAuth(url: comps.url!, callbackScheme: scheme)
        let items = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let err = items.first(where: { $0.name == "error" })?.value {
            throw OAuthError.network("Accesso Microsoft negato: \(err)")
        }
        guard items.first(where: { $0.name == "state" })?.value == state,
              let code = items.first(where: { $0.name == "code" })?.value else {
            throw OAuthError.invalidCallback
        }

        var token = try await exchangeMicrosoftCode(code: code, clientId: clientId, redirectUri: redirectUri, codeVerifier: codeVerifier)
        if let profile = try? await fetchMicrosoftProfile(accessToken: token.accessToken) {
            token.email = profile.mail ?? profile.userPrincipalName
            token.name = profile.displayName
        }

        LocalStore.shared.saveToken(token, provider: "microsoft")
        return token
    }

    public func ensureFreshMicrosoftToken(config: OAuthConfig, forceRefresh: Bool = false) async -> StoredToken? {
        guard let session = LocalStore.shared.loadToken(provider: "microsoft") else { return nil }
        let now = Date().timeIntervalSince1970
        if !forceRefresh && now < session.expiresAt - 600 { return session }
        guard let refresh = session.refreshToken, !refresh.isEmpty, !config.microsoftClientId.isEmpty else {
            return now < session.expiresAt ? session : nil
        }

        var req = URLRequest(url: URL(string: "https://login.microsoftonline.com/common/oauth2/v2.0/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Self.formEncode([
            "client_id": config.microsoftClientId,
            "grant_type": "refresh_token",
            "refresh_token": refresh,
            "scope": msScopes
        ])

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, http.statusCode == 200,
              let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: data),
              let access = parsed.access_token else {
            return now < session.expiresAt ? session : nil
        }

        let updated = StoredToken(
            accessToken: access,
            refreshToken: parsed.refresh_token ?? session.refreshToken,
            encryptedSession: nil,
            expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
            email: session.email,
            name: session.name,
            avatarUrl: session.avatarUrl
        )
        LocalStore.shared.saveToken(updated, provider: "microsoft")
        return updated
    }

    // MARK: - Private Network Exchanges

    private func startWebAuth(url: URL, callbackScheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] callbackURL, error in
                Task { @MainActor in
                    self?.activeSession = nil
                    if let error {
                        if (error as NSError).code == ASWebAuthenticationSessionError.canceledLogin.rawValue {
                            continuation.resume(throwing: OAuthError.cancelled)
                        } else {
                            continuation.resume(throwing: OAuthError.network(error.localizedDescription))
                        }
                        return
                    }
                    guard let callbackURL else {
                        continuation.resume(throwing: OAuthError.invalidCallback)
                        return
                    }
                    continuation.resume(returning: callbackURL)
                }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.activeSession = session
            session.start()
        }
    }

    private func exchangeGoogleCode(
        code: String,
        clientId: String,
        redirectUri: String,
        codeVerifier: String,
        workerUrl: String
    ) async throws -> StoredToken {
        // Direct PKCE exchange first (works natively for Google iOS Client IDs)
        var req = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Self.formEncode([
            "code": code,
            "client_id": clientId,
            "redirect_uri": redirectUri,
            "code_verifier": codeVerifier,
            "grant_type": "authorization_code"
        ])

        if let (data, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, http.statusCode == 200,
           let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: data),
           let access = parsed.access_token {
            return StoredToken(
                accessToken: access,
                refreshToken: parsed.refresh_token,
                encryptedSession: nil,
                expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
                email: nil, name: nil, avatarUrl: nil
            )
        }

        // Fallback: Cloudflare OAuth Worker (for Web Client IDs)
        let base = workerUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !base.isEmpty, let url = URL(string: "\(base)/oauth/exchange") else {
            throw OAuthError.network("Scambio token Google fallito. Configura un Google iOS Client ID oppure verifica il Worker OAuth.")
        }
        var wReq = URLRequest(url: url)
        wReq.httpMethod = "POST"
        wReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        wReq.httpBody = try JSONSerialization.data(withJSONObject: [
            "code": code,
            "redirect_uri": redirectUri,
            "code_verifier": codeVerifier
        ])
        let (wData, wResp) = try await URLSession.shared.data(for: wReq)
        guard let http = wResp as? HTTPURLResponse, http.statusCode == 200,
              let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: wData),
              let access = parsed.access_token else {
            throw OAuthError.network("Scambio OAuth sul Worker fallito.")
        }
        return StoredToken(
            accessToken: access,
            refreshToken: parsed.refresh_token,
            encryptedSession: parsed.encrypted_session,
            expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
            email: nil, name: nil, avatarUrl: nil
        )
    }

    private func refreshGoogleDirectly(refreshToken: String, clientId: String, existing: StoredToken) async throws -> StoredToken {
        var req = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Self.formEncode([
            "client_id": clientId,
            "grant_type": "refresh_token",
            "refresh_token": refreshToken
        ])
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
              let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: data),
              let access = parsed.access_token else {
            throw OAuthError.authExpired("Rinnovo token Google fallito.")
        }
        return StoredToken(
            accessToken: access,
            refreshToken: parsed.refresh_token ?? existing.refreshToken,
            encryptedSession: existing.encryptedSession,
            expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
            email: existing.email, name: existing.name, avatarUrl: existing.avatarUrl
        )
    }

    private func refreshGoogleViaWorker(workerUrl: String, existing: StoredToken) async throws -> StoredToken {
        let base = workerUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: "\(base)/oauth/refresh") else {
            throw OAuthError.network("Worker URL non valido.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: [
            "encrypted_session": existing.encryptedSession ?? ""
        ])
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
              let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: data),
              let access = parsed.access_token else {
            throw OAuthError.authExpired("Rinnovo sessione Worker fallito.")
        }
        return StoredToken(
            accessToken: access,
            refreshToken: existing.refreshToken,
            encryptedSession: parsed.encrypted_session ?? existing.encryptedSession,
            expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
            email: existing.email, name: existing.name, avatarUrl: existing.avatarUrl
        )
    }

    private func exchangeMicrosoftCode(code: String, clientId: String, redirectUri: String, codeVerifier: String) async throws -> StoredToken {
        var req = URLRequest(url: URL(string: "https://login.microsoftonline.com/common/oauth2/v2.0/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        req.httpBody = Self.formEncode([
            "client_id": clientId,
            "code": code,
            "redirect_uri": redirectUri,
            "code_verifier": codeVerifier,
            "grant_type": "authorization_code",
            "scope": msScopes
        ])
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
              let parsed = try? JSONDecoder().decode(OAuthTokenResponse.self, from: data),
              let access = parsed.access_token else {
            throw OAuthError.network("Scambio token Microsoft fallito.")
        }
        return StoredToken(
            accessToken: access,
            refreshToken: parsed.refresh_token,
            encryptedSession: nil,
            expiresAt: Date().timeIntervalSince1970 + Double(max(60, (parsed.expires_in ?? 3600) - 60)),
            email: nil, name: nil, avatarUrl: nil
        )
    }

    private func fetchGoogleProfile(accessToken: String) async throws -> GoogleUserInfo {
        var req = URLRequest(url: URL(string: "https://www.googleapis.com/oauth2/v2/userinfo")!)
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(GoogleUserInfo.self, from: data)
    }

    private func fetchMicrosoftProfile(accessToken: String) async throws -> MicrosoftUserInfo {
        var req = URLRequest(url: URL(string: "https://graph.microsoft.com/v1.0/me")!)
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(MicrosoftUserInfo.self, from: data)
    }

    // MARK: - Crypto & URL Utilities

    private static func randomBase64URL(byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func sha256Base64URL(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        return Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func reversedGoogleScheme(from clientId: String) -> String? {
        let suffix = ".apps.googleusercontent.com"
        guard clientId.hasSuffix(suffix) else { return nil }
        let prefix = String(clientId.dropLast(suffix.count))
        guard !prefix.isEmpty else { return nil }
        return "com.googleusercontent.apps.\(prefix)"
    }

    private static func formEncode(_ params: [String: String]) -> Data? {
        var comps = URLComponents()
        comps.queryItems = params.map { URLQueryItem(name: $0.key, value: $0.value) }
        return comps.percentEncodedQuery?.data(using: .utf8)
    }
}

private struct OAuthTokenResponse: Decodable {
    let access_token: String?
    let refresh_token: String?
    let encrypted_session: String?
    let expires_in: Int?
}

private struct GoogleUserInfo: Decodable {
    let email: String?
    let name: String?
    let picture: String?
}

private struct MicrosoftUserInfo: Decodable {
    let displayName: String?
    let mail: String?
    let userPrincipalName: String?
}
