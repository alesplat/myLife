import SwiftUI

public struct SectionPalette: Sendable {
    public let key: SectionColorKey
    public let label: String
    public let dotHex: String
    public let lightPrimary: String
    public let lightContainer: String
    public let lightOnContainer: String
    public let lightSubtle: String
    public let darkPrimary: String
    public let darkContainer: String
    public let darkOnContainer: String
    public let darkSubtle: String

    public var dot: Color { Color(hex: dotHex) }

    public func primary(for scheme: ColorScheme) -> Color {
        Color(hex: scheme == .dark ? darkPrimary : lightPrimary)
    }

    public func container(for scheme: ColorScheme) -> Color {
        Color(hex: scheme == .dark ? darkContainer : lightContainer)
    }

    public func onContainer(for scheme: ColorScheme) -> Color {
        Color(hex: scheme == .dark ? darkOnContainer : lightOnContainer)
    }

    public func subtle(for scheme: ColorScheme) -> Color {
        Color(hex: scheme == .dark ? darkSubtle : lightSubtle)
    }
}

public enum ThemePalette {
    public static let all: [SectionColorKey: SectionPalette] = [
        .sage: SectionPalette(
            key: .sage, label: "Salvia", dotHex: "#5A8570",
            lightPrimary: "#3E6A58", lightContainer: "#D3E6D8", lightOnContainer: "#153326", lightSubtle: "#EAF3EC",
            darkPrimary: "#98C7B1", darkContainer: "#264236", darkOnContainer: "#D6EFE2", darkSubtle: "#1E2D26"
        ),
        .blue: SectionPalette(
            key: .blue, label: "Blu polvere", dotHex: "#5B7C9D",
            lightPrimary: "#416487", lightContainer: "#D4E3F3", lightOnContainer: "#142A40", lightSubtle: "#EAF1F9",
            darkPrimary: "#9EC2E6", darkContainer: "#26394D", darkOnContainer: "#D8E9FA", darkSubtle: "#1E2935"
        ),
        .terracotta: SectionPalette(
            key: .terracotta, label: "Terracotta", dotHex: "#B5745A",
            lightPrimary: "#94563E", lightContainer: "#F2DDD3", lightOnContainer: "#3D1E13", lightSubtle: "#FAF0EB",
            darkPrimary: "#E5B09B", darkContainer: "#4B2D22", darkOnContainer: "#F9E4DB", darkSubtle: "#32221C"
        ),
        .lavender: SectionPalette(
            key: .lavender, label: "Lavanda", dotHex: "#8474A8",
            lightPrimary: "#66578B", lightContainer: "#E5DEF5", lightOnContainer: "#261C3E", lightSubtle: "#F3F0FA",
            darkPrimary: "#C5B8E8", darkContainer: "#372E4E", darkOnContainer: "#ECE6FA", darkSubtle: "#262134"
        ),
        .ochre: SectionPalette(
            key: .ochre, label: "Ocra", dotHex: "#A88A48",
            lightPrimary: "#876B2E", lightContainer: "#F1E6C8", lightOnContainer: "#36280B", lightSubtle: "#FAF5E7",
            darkPrimary: "#DFC78B", darkContainer: "#46391C", darkOnContainer: "#F7EED7", darkSubtle: "#2E2819"
        ),
        .rose: SectionPalette(
            key: .rose, label: "Rosa antico", dotHex: "#A86D7C",
            lightPrimary: "#8C5060", lightContainer: "#F2DCE2", lightOnContainer: "#3B1822", lightSubtle: "#FAF0F2",
            darkPrimary: "#E2AEBC", darkContainer: "#4A2932", darkOnContainer: "#F9E4E9", darkSubtle: "#312025"
        ),
        .teal: SectionPalette(
            key: .teal, label: "Ottanio", dotHex: "#3D8B8E",
            lightPrimary: "#2B6E70", lightContainer: "#CBE8E8", lightOnContainer: "#0F3233", lightSubtle: "#E6F4F4",
            darkPrimary: "#8ACBCE", darkContainer: "#1F4244", darkOnContainer: "#D2F2F2", darkSubtle: "#1A2E2F"
        ),
        .coral: SectionPalette(
            key: .coral, label: "Corallo", dotHex: "#D46A5E",
            lightPrimary: "#B24D42", lightContainer: "#FADBD7", lightOnContainer: "#461813", lightSubtle: "#FDF0EE",
            darkPrimary: "#F2A49B", darkContainer: "#522722", darkOnContainer: "#FDE4E1", darkSubtle: "#36201D"
        ),
        .amber: SectionPalette(
            key: .amber, label: "Ambra", dotHex: "#C97B36",
            lightPrimary: "#A35D1E", lightContainer: "#F8E2CC", lightOnContainer: "#3E2006", lightSubtle: "#FCF3EA",
            darkPrimary: "#EDB682", darkContainer: "#4F3116", darkOnContainer: "#FBE8D6", darkSubtle: "#332417"
        ),
        .indigo: SectionPalette(
            key: .indigo, label: "Indaco", dotHex: "#5865B5",
            lightPrimary: "#404D99", lightContainer: "#DCE0F8", lightOnContainer: "#171E47", lightSubtle: "#EEF0FC",
            darkPrimary: "#A6B0EC", darkContainer: "#293059", darkOnContainer: "#E2E6FC", darkSubtle: "#20243C"
        ),
        .emerald: SectionPalette(
            key: .emerald, label: "Smeraldo", dotHex: "#3F9668",
            lightPrimary: "#29754E", lightContainer: "#CDECD9", lightOnContainer: "#0E3320", lightSubtle: "#E8F7EE",
            darkPrimary: "#89D4AA", darkContainer: "#1E4630", darkOnContainer: "#D4F5E2", darkSubtle: "#192F23"
        ),
        .plum: SectionPalette(
            key: .plum, label: "Prugna", dotHex: "#9E5C8B",
            lightPrimary: "#7E406C", lightContainer: "#F0D9E9", lightOnContainer: "#38142E", lightSubtle: "#F9EEF6",
            darkPrimary: "#DBA2CA", darkContainer: "#4A253F", darkOnContainer: "#F7E3F1", darkSubtle: "#311E2B"
        ),
        .slate: SectionPalette(
            key: .slate, label: "Ardesia", dotHex: "#667582",
            lightPrimary: "#4B5A66", lightContainer: "#DCE3E8", lightOnContainer: "#1C252C", lightSubtle: "#EEF2F5",
            darkPrimary: "#A9B8C4", darkContainer: "#2E373F", darkOnContainer: "#E3EAF0", darkSubtle: "#22282D"
        ),
        .sky: SectionPalette(
            key: .sky, label: "Cielo", dotHex: "#438CC2",
            lightPrimary: "#2B6EA0", lightContainer: "#CFE6F7", lightOnContainer: "#0F2D45", lightSubtle: "#E9F4FC",
            darkPrimary: "#8EC5EE", darkContainer: "#1F3E57", darkOnContainer: "#D8EEFC", darkSubtle: "#1A2B3A"
        ),
    ]

    public static func palette(for key: SectionColorKey) -> SectionPalette {
        all[key] ?? all[.sage]!
    }

    public static func ambientBackground(accent: SectionPalette, scheme: ColorScheme) -> LinearGradient {
        if scheme == .dark {
            return LinearGradient(
                colors: [
                    accent.dot.opacity(0.22),
                    Color(hex: "#0D1014"),
                    Color(hex: "#0B0D10")
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        } else {
            return LinearGradient(
                colors: [
                    accent.container(for: .light).opacity(0.55),
                    Color(hex: "#F5F7FA"),
                    accent.subtle(for: .light).opacity(0.65)
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        }
    }
}

public extension Color {
    init(hex: String) {
        let clean = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        Scanner(string: clean).scanHexInt64(&int)
        let r, g, b, a: UInt64
        switch clean.count {
        case 3:
            (r, g, b, a) = ((int >> 8) * 17, (int >> 4 & 0xF) * 17, (int & 0xF) * 17, 255)
        case 6:
            (r, g, b, a) = (int >> 16, int >> 8 & 0xFF, int & 0xFF, 255)
        case 8:
            (r, g, b, a) = (int >> 24, int >> 16 & 0xFF, int >> 8 & 0xFF, int & 0xFF)
        default:
            (r, g, b, a) = (128, 128, 128, 255)
        }
        self.init(
            .sRGB,
            red: Double(r) / 255.0,
            green: Double(g) / 255.0,
            blue: Double(b) / 255.0,
            opacity: Double(a) / 255.0
        )
    }
}
