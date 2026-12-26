import SwiftUI

struct CalendarEventCardView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    let event: CalendarEvent
    let onOpenNote: () -> Void

    @State private var showPeopleSheet = false
    @State private var showRenameAlert = false
    @State private var editedTitle = ""

    private var accentColor: Color {
        if let hex = event.calendarColor, !hex.isEmpty {
            return Color(hex: hex)
        }
        return event.provider == .teams ? Color(hex: "#5865B5") : store.activePalette.primary(for: colorScheme)
    }

    var body: some View {
        HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 3)
                .fill(accentColor)
                .frame(width: 4)

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: event.provider == .teams ? "video.fill" : "calendar")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(accentColor)
                    Text(event.startTime + (event.endTime.isEmpty ? "" : " – \(event.endTime)"))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    if let calName = event.calendarName {
                        Text("• \(calName)")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer()
                }

                Text(event.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(2)

                HStack(spacing: 8) {
                    if event.organizer != nil || !event.attendees.isEmpty {
                        Button {
                            showPeopleSheet = true
                        } label: {
                            Label("\(event.attendees.count + (event.organizer == nil ? 0 : 1)) partecipanti", systemImage: "person.2")
                                .font(.caption2.weight(.medium))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .liquidGlassCapsule()
                        }
                        .buttonStyle(.plain)
                    }

                    if let joinStr = event.joinUrl, let url = URL(string: joinStr) {
                        Button {
                            openURL(url)
                        } label: {
                            Label("Partecipa", systemImage: "video.badge.checkmark")
                                .font(.caption2.weight(.semibold))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(accentColor.opacity(0.18), in: Capsule())
                                .foregroundStyle(accentColor)
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer()

                    Button(action: onOpenNote) {
                        Label("Appunti", systemImage: "note.text.badge.plus")
                            .font(.caption2.weight(.semibold))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .liquidGlassCapsule(tint: accentColor)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.top, 2)
            }
        }
        .padding(12)
        .liquidGlassCard(cornerRadius: 18, tint: accentColor)
        .contextMenu {
            Button(action: onOpenNote) {
                Label("Apri o crea nota riunione", systemImage: "note.text")
            }
            Button {
                editedTitle = event.title
                showRenameAlert = true
            } label: {
                Label("Rinomina evento", systemImage: "pencil")
            }
            Button(role: .destructive) {
                store.hideCalendarEvent(id: event.id)
            } label: {
                Label("Nascondi evento", systemImage: "eye.slash")
            }
        }
        .alert("Rinomina evento", isPresented: $showRenameAlert) {
            TextField("Titolo evento", text: $editedTitle)
            Button("Annulla", role: .cancel) {}
            Button("Salva") {
                let clean = editedTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                if !clean.isEmpty {
                    store.overrideEventTitle(eventId: event.id, newTitle: clean)
                }
            }
        }
        .sheet(isPresented: $showPeopleSheet) {
            NavigationStack {
                List {
                    if let org = event.organizer {
                        Section("Organizzatore") {
                            Label(org, systemImage: "person.crop.circle.badge.checkmark")
                        }
                    }
                    if !event.attendees.isEmpty {
                        Section("Invitati") {
                            ForEach(event.attendees, id: \.self) { person in
                                Label(person, systemImage: "person.circle")
                            }
                        }
                    }
                    if let opt = event.optionalAttendees, !opt.isEmpty {
                        Section("Opzionali") {
                            ForEach(opt, id: \.self) { person in
                                Label(person, systemImage: "person.circle.fill")
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .navigationTitle("Partecipanti")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Chiudi") { showPeopleSheet = false }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }
}
