import SwiftUI

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    @State private var googleClientId = ""
    @State private var microsoftClientId = ""
    @State private var workerUrl = ""
    @State private var geminiKey = ""
    @State private var groqKey = ""
    @State private var newEnvName = ""
    @State private var showNewEnvAlert = false

    var body: some View {
        NavigationStack {
            Form {
                // 1. Account & Google Drive Sync
                Section("Google Drive e Calendari") {
                    if store.authStatus.google.connected {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(store.authStatus.google.name ?? "Account Google")
                                    .font(.headline)
                                Text(store.authStatus.google.email ?? "Connesso")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Sincronizza") {
                                Task {
                                    await store.syncNow(silent: false)
                                    await store.refreshCalendars()
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                        }
                        Button("Disconnetti Google", role: .destructive) {
                            store.logout(provider: "google")
                        }
                    } else {
                        Button {
                            Task { await store.loginGoogle() }
                        } label: {
                            Label("Accedi con Google Drive", systemImage: "icloud.and.arrow.up")
                                .font(.headline)
                        }
                    }

                    if store.authStatus.microsoft.connected {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(store.authStatus.microsoft.name ?? "Microsoft Outlook / Teams")
                                    .font(.subheadline.weight(.semibold))
                                Text(store.authStatus.microsoft.email ?? "Connesso")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Disconnetti", role: .destructive) {
                                store.logout(provider: "microsoft")
                            }
                            .controlSize(.small)
                        }
                    } else {
                        Button {
                            Task { await store.loginMicrosoft() }
                        } label: {
                            Label("Connetti Outlook / Teams", systemImage: "video.fill")
                        }
                    }
                }

                // 2. Active Environment Calendars
                if !store.availableGoogleCalendars.isEmpty {
                    Section("Calendari importati in «\(store.activeEnvironment.name)»") {
                        ForEach(store.availableGoogleCalendars) { cal in
                            let selectedList = store.activeEnvironment.googleCalendars ?? store.settings.googleCalendars
                            let isEnabled = selectedList.contains(where: { $0.id == cal.id })
                            Toggle(isOn: Binding(
                                get: { isEnabled },
                                set: { enabled in
                                    toggleGoogleCalendar(calId: cal.id, enabled: enabled)
                                }
                            )) {
                                HStack(spacing: 8) {
                                    Circle()
                                        .fill(Color(hex: cal.backgroundColor ?? "#5A8570"))
                                        .frame(width: 10, height: 10)
                                    Text(cal.summary)
                                }
                            }
                        }
                    }
                }

                // 3. Environments
                Section("Ambienti di lavoro") {
                    ForEach(store.settings.environments) { env in
                        Button {
                            store.switchEnvironment(to: env.id)
                        } label: {
                            HStack {
                                Text(env.name).foregroundStyle(.primary)
                                Spacer()
                                if env.id == store.activeEnvironmentId {
                                    Image(systemName: "checkmark").foregroundStyle(.tint)
                                }
                            }
                        }
                    }
                    Button {
                        showNewEnvAlert = true
                    } label: {
                        Label("Nuovo ambiente", systemImage: "plus.circle")
                    }
                }

                // 4. Aspetto e Liquid Glass
                Section("Aspetto e Tema") {
                    Picker("Tema", selection: Binding(
                        get: { store.activeThemeMode },
                        set: { mode in
                            store.updateActiveEnvironmentPreferences { $0.theme = mode }
                        }
                    )) {
                        ForEach(ThemeMode.allCases, id: \.self) { m in
                            Text(m.label).tag(m)
                        }
                    }

                    Picker("Colore Giornata", selection: Binding(
                        get: { store.activeEnvironment.preferences?.giornataColor ?? .sage },
                        set: { col in
                            store.updateActiveEnvironmentPreferences { $0.giornataColor = col }
                        }
                    )) {
                        ForEach(SectionColorKey.allCases) { key in
                            Text(ThemePalette.palette(for: key).label).tag(key)
                        }
                    }

                    Picker("Colore To-Do", selection: Binding(
                        get: { store.activeEnvironment.preferences?.todoColor ?? .indigo },
                        set: { col in
                            store.updateActiveEnvironmentPreferences { $0.todoColor = col }
                        }
                    )) {
                        ForEach(SectionColorKey.allCases) { key in
                            Text(ThemePalette.palette(for: key).label).tag(key)
                        }
                    }

                    Stepper(
                        "Dimensione testo note: \(Int(store.settings.defaultNoteFontSize)) pt",
                        value: Binding(
                            get: { store.settings.defaultNoteFontSize },
                            set: { val in
                                store.settings.defaultNoteFontSize = val
                                store.settings.updatedAt = LocalStore.shared.nextUpdatedAt(store.settings.updatedAt)
                                LocalStore.shared.saveUiSettings(store.settings)
                            }
                        ),
                        in: 12...24,
                        step: 1
                    )
                }

                // 5. Assistente AI & Trascrizione Audio
                Section("Assistente AI e Audio (Keychain locale)") {
                    Picker("Provider AI", selection: Binding(
                        get: { store.aiPreferences.provider },
                        set: { p in store.updateAIPreferences { $0.provider = p } }
                    )) {
                        ForEach(AIProvider.allCases) { p in Text(p.label).tag(p) }
                    }

                    Picker("Provider Audio", selection: Binding(
                        get: { store.aiPreferences.audioProvider },
                        set: { p in store.updateAIPreferences { $0.audioProvider = p } }
                    )) {
                        ForEach(AIProvider.allCases) { p in Text(p.label).tag(p) }
                    }

                    SecureField("Google Gemini API Key", text: $geminiKey)
                        .onChange(of: geminiKey) { _, v in LocalStore.shared.saveAPIKey(v, provider: .gemini) }

                    SecureField("Groq API Key", text: $groqKey)
                        .onChange(of: groqKey) { _, v in LocalStore.shared.saveAPIKey(v, provider: .groq) }
                }

                // 6. Configurazione OAuth Avanzata
                Section("Configurazione OAuth (iOS / Worker)") {
                    TextField("Google OAuth Client ID", text: $googleClientId)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("Microsoft Client ID (opzionale)", text: $microsoftClientId)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("OAuth Worker URL", text: $workerUrl)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Salva configurazione OAuth") {
                        store.updateOAuthConfig(OAuthConfig(
                            googleClientId: googleClientId,
                            microsoftClientId: microsoftClientId,
                            oauthWorkerUrl: workerUrl,
                            customRedirectScheme: store.oauthConfig.customRedirectScheme
                        ))
                        store.showToast("Configurazione OAuth salvata")
                    }
                }

                Section("Informazioni") {
                    LabeledContent("Versione", value: "myLife iOS 2.0 (Liquid Glass)")
                    LabeledContent("File Sync Drive", value: "giorno-sync.json")
                }
            }
            .navigationTitle("Impostazioni")
            .onAppear {
                googleClientId = store.oauthConfig.googleClientId
                microsoftClientId = store.oauthConfig.microsoftClientId
                workerUrl = store.oauthConfig.oauthWorkerUrl
                geminiKey = LocalStore.shared.loadAPIKey(provider: .gemini)
                groqKey = LocalStore.shared.loadAPIKey(provider: .groq)
            }
            .alert("Nuovo ambiente", isPresented: $showNewEnvAlert) {
                TextField("Nome ambiente (es. Università)", text: $newEnvName)
                Button("Annulla", role: .cancel) {}
                Button("Crea") {
                    store.createEnvironment(name: newEnvName)
                    newEnvName = ""
                }
            }
        }
    }

    private func toggleGoogleCalendar(calId: String, enabled: Bool) {
        guard let idx = store.settings.environments.firstIndex(where: { $0.id == store.activeEnvironmentId }) else { return }
        var list = store.settings.environments[idx].googleCalendars ?? store.settings.googleCalendars
        if enabled {
            if !list.contains(where: { $0.id == calId }) {
                list.append(SelectedGoogleCalendar(id: calId, provider: .google))
            }
        } else {
            list.removeAll { $0.id == calId }
        }
        store.settings.environments[idx].googleCalendars = list
        store.settings.updatedAt = LocalStore.shared.nextUpdatedAt(store.settings.updatedAt)
        LocalStore.shared.saveUiSettings(store.settings)
        Task { await store.refreshCalendars() }
    }
}
