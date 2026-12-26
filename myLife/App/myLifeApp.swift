import SwiftUI

@main
struct myLifeApp: App {
    @State private var store = AppStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .preferredColorScheme(store.preferredColorScheme)
                .tint(store.activePalette.primary(for: store.preferredColorScheme))
                .task {
                    if store.authStatus.google.connected {
                        await store.syncNow(silent: true)
                    }
                    if store.authStatus.google.connected || store.authStatus.microsoft.connected {
                        await store.refreshCalendars()
                    }
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active && store.authStatus.google.connected {
                        Task {
                            await store.syncNow(silent: true)
                            await store.refreshCalendars()
                        }
                    }
                }
        }
    }
}
