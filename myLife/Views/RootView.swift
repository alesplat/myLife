import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        @Bindable var bindableStore = store

        ZStack(alignment: .bottom) {
            TabView(selection: $bindableStore.selectedTab) {
                Tab("Giornata", systemImage: "calendar.day.timeline.left", value: AppTab.giornata) {
                    GiornataFeedView()
                }

                Tab("Note", systemImage: "folder.fill", value: AppTab.notes) {
                    SectionsAndNotesView()
                }

                Tab("To-Do", systemImage: "checklist", value: AppTab.todo) {
                    TodoBoardView()
                }

                Tab("Impostazioni", systemImage: "gearshape.fill", value: AppTab.settings) {
                    SettingsView()
                }

                Tab("Cerca", systemImage: "magnifyingglass", value: AppTab.search, role: .search) {
                    GlobalSearchView()
                }
            }
            .liquidTabBarBehavior()

            if let toast = store.toastMessage {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(store.activePalette.primary(for: colorScheme))
                    Text(toast)
                        .font(.subheadline.weight(.medium))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .liquidGlassCapsule(tint: store.activePalette.dot, interactive: false)
                .padding(.bottom, 76)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.85), value: store.toastMessage)
    }
}

/// Reusable Liquid Glass environment switcher + Drive sync status toolbar cluster.
struct EnvironmentAndSyncToolbar: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(spacing: 8) {
            Menu {
                ForEach(store.settings.environments) { env in
                    Button {
                        store.switchEnvironment(to: env.id)
                    } label: {
                        Label(env.name, systemImage: env.id == store.activeEnvironmentId ? "checkmark.circle.fill" : "circle")
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    Circle()
                        .fill(store.activePalette.dot)
                        .frame(width: 8, height: 8)
                    Text(store.activeEnvironment.name)
                        .font(.subheadline.weight(.semibold))
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 6)
                .liquidGlassCapsule(tint: store.activePalette.dot)
            }

            Button {
                Task {
                    await store.syncNow(silent: false)
                    await store.refreshCalendars()
                }
            } label: {
                Group {
                    switch store.syncState {
                    case .syncing:
                        ProgressView().controlSize(.small)
                    case .synced:
                        Image(systemName: "icloud.and.arrow.up.fill")
                            .foregroundStyle(store.activePalette.primary(for: colorScheme))
                    case .error:
                        Image(systemName: "exclamationmark.icloud.fill")
                            .foregroundStyle(.orange)
                    case .idle:
                        Image(systemName: store.authStatus.google.connected ? "icloud" : "icloud.slash")
                            .foregroundStyle(.secondary)
                    }
                }
                .frame(width: 32, height: 32)
                .liquidGlassCapsule()
            }
            .accessibilityLabel("Sincronizza Google Drive")
        }
    }
}
