import PhotosUI
import SwiftUI
import UIKit

struct NoteEditorView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    let noteId: String

    @State private var titleDraft: String = ""
    @State private var htmlDraft: String = "<p></p>"
    @State private var pendingCommand: RichTextCommand?
    @State private var selectedText: String = ""
    @State private var scrollJumpDirection: String?
    @State private var hideJumpTask: Task<Void, Never>?

    @State private var showAISheet = false
    @State private var showAudioSheet = false
    @State private var showTableSheet = false
    @State private var showDateBoxSheet = false
    @State private var showHistorySheet = false
    @State private var showSyncSheet = false
    @State private var showSymbolPicker = false
    @State private var selectedPhotoItem: PhotosPickerItem?

    private var note: NoteItem? { store.note(byId: noteId) }
    private var section: SectionItem? { note.flatMap { store.section(byId: $0.sectionId) } }
    private var palette: SectionPalette { ThemePalette.palette(for: section?.color ?? store.activeAccentColorKey) }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            ThemePalette.ambientBackground(accent: palette, scheme: colorScheme)
                .ignoresSafeArea()

            VStack(spacing: 0) {
                // Title & meta header
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Circle()
                            .fill(palette.dot)
                            .frame(width: 9, height: 9)
                        Text(section?.name ?? "Giornata")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.primary(for: colorScheme))
                        if let note {
                            Text("• \(DateHelpers.italianShortDate(fromIso: note.dateIso))")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            if let gid = note.syncGroupId, !gid.isEmpty {
                                Image(systemName: "link")
                                    .font(.caption2)
                                    .foregroundStyle(palette.primary(for: colorScheme))
                            }
                        }
                        Spacer()
                    }

                    TextField("Titolo della nota…", text: $titleDraft, axis: .vertical)
                        .font(.title2.weight(.bold))
                        .onChange(of: titleDraft) { _, newValue in
                            store.patchNote(id: noteId) { $0.title = newValue }
                        }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 10)

                // Floating Liquid Glass Multi-Function Formatting Bar
                formattingToolbar
                    .padding(.horizontal, 12)
                    .padding(.bottom, 8)

                // Native UIKit Rich Text Editor (100% iOS 26 keyboard + Backspace hold + selection)
                RichTextEditorRepresentable(
                    noteId: noteId,
                    html: Binding(
                        get: { htmlDraft },
                        set: { newVal in
                            htmlDraft = newVal
                            store.patchNote(id: noteId) { $0.contentHtml = newVal }
                        }
                    ),
                    baseFontSize: CGFloat(note?.defaultFontSize ?? store.settings.defaultNoteFontSize),
                    pendingCommand: pendingCommand,
                    onCommandConsumed: { pendingCommand = nil },
                    onSelectionChange: { selectedText = $0 },
                    onScrollDirectionChange: { dir in
                        scrollJumpDirection = dir
                        hideJumpTask?.cancel()
                        if dir != nil {
                            hideJumpTask = Task {
                                try? await Task.sleep(nanoseconds: 2_500_000_000)
                                if !Task.isCancelled { scrollJumpDirection = nil }
                            }
                        }
                    }
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            // Floating ScrollJumpButton (Torna in alto / Vai in fondo)
            if let dir = scrollJumpDirection {
                Button {
                    pendingCommand = dir == "down" ? .scrollToBottom : .scrollToTop
                    scrollJumpDirection = nil
                } label: {
                    Image(systemName: dir == "down" ? "arrow.down" : "arrow.up")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(palette.onContainer(for: colorScheme))
                        .frame(width: 44, height: 44)
                        .liquidGlassCapsule(tint: palette.dot)
                }
                .padding(.trailing, 18)
                .padding(.bottom, 22)
                .transition(.scale.combined(with: .opacity))
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    showAISheet = true
                } label: {
                    Image(systemName: "sparkles")
                }
                .accessibilityLabel("Assistente AI")

                Button {
                    showAudioSheet = true
                } label: {
                    Image(systemName: "mic.fill")
                }
                .accessibilityLabel("Trascrivi audio")

                Menu {
                    if let note {
                        Button {
                            store.patchNote(id: noteId) { $0.pinned = !(note.pinned ?? false) }
                        } label: {
                            Label(note.isPinned ? "Rimuovi fissaggio" : "Fissa in alto", systemImage: note.isPinned ? "pin.slash" : "pin")
                        }

                        Button {
                            store.patchNote(id: noteId) {
                                $0.todoStatus = ($0.todoStatus == nil) ? .todo : nil
                            }
                            store.showToast(note.todoStatus == nil ? "Aggiunta a To-Do" : "Rimossa da To-Do")
                        } label: {
                            Label(note.todoStatus == nil ? "Aggiungi a To-Do" : "Rimuovi da To-Do", systemImage: "checklist")
                        }

                        Button {
                            store.patchNote(id: noteId, recordHistory: true) { _ in }
                            showHistorySheet = true
                        } label: {
                            Label("Cronologia versioni", systemImage: "clock.arrow.circlepath")
                        }

                        Button {
                            showSyncSheet = true
                        } label: {
                            Label("Copie sincronizzate", systemImage: "link")
                        }

                        ShareLink(item: NoteHTMLCodec.markdownExport(for: note)) {
                            Label("Esporta / Condividi Markdown", systemImage: "square.and.arrow.up")
                        }

                        Divider()

                        Button(role: .destructive) {
                            store.moveNoteToTrash(id: noteId)
                            dismiss()
                        } label: {
                            Label("Sposta nel Cestino", systemImage: "trash")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .onAppear {
            if let note {
                titleDraft = note.title
                htmlDraft = note.contentHtml
            }
        }
        .onDisappear {
            store.patchNote(id: noteId, recordHistory: true) { _ in }
        }
        .onChange(of: selectedPhotoItem) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self),
                   let img = UIImage(data: data) {
                    pendingCommand = .insertImage(img)
                }
                selectedPhotoItem = nil
            }
        }
        .sheet(isPresented: $showAISheet) {
            AIAssistSheet(
                noteTitle: titleDraft,
                contextText: selectedText.isEmpty ? NoteHTMLCodec.plainText(from: htmlDraft) : selectedText,
                isSelection: !selectedText.isEmpty
            ) { resultText in
                pendingCommand = .insertPlainText("\n\n\(resultText)")
            }
        }
        .sheet(isPresented: $showAudioSheet) {
            AudioTranscribeSheet { transcript in
                pendingCommand = .insertPlainText("\n\(transcript)")
            }
        }
        .sheet(isPresented: $showTableSheet) {
            InsertTableSheet { table in
                htmlDraft = NoteHTMLCodec.appendTableHTML(table, to: htmlDraft)
                store.patchNote(id: noteId) { $0.contentHtml = htmlDraft }
            }
        }
        .sheet(isPresented: $showDateBoxSheet) {
            InsertDateBoxSheet { box in
                htmlDraft = NoteHTMLCodec.appendDateBoxHTML(box, to: htmlDraft)
                store.patchNote(id: noteId) { $0.contentHtml = htmlDraft }
            }
        }
        .sheet(isPresented: $showHistorySheet) {
            NoteHistorySheet(noteId: noteId) { restored in
                titleDraft = restored.title
                htmlDraft = restored.contentHtml
                store.patchNote(id: noteId) {
                    $0.title = restored.title
                    $0.contentHtml = restored.contentHtml
                }
            }
        }
        .sheet(isPresented: $showSyncSheet) {
            LinkSyncSheet(noteId: noteId)
        }
        .sheet(isPresented: $showSymbolPicker) {
            SymbolPickerSheet { sym in
                pendingCommand = .insertPlainText(sym)
            }
        }
    }

    private var formattingToolbar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                toolbarIcon("arrow.uturn.backward") { pendingCommand = .undo }
                toolbarIcon("arrow.uturn.forward") { pendingCommand = .redo }

                Divider().frame(height: 18)

                toolbarIcon("bold") { pendingCommand = .toggleBold }
                toolbarIcon("italic") { pendingCommand = .toggleItalic }
                toolbarIcon("underline") { pendingCommand = .toggleUnderline }
                toolbarIcon("strikethrough") { pendingCommand = .toggleStrikethrough }

                Menu {
                    Button("Titolo 1") { pendingCommand = .setHeading(1) }
                    Button("Titolo 2") { pendingCommand = .setHeading(2) }
                    Button("Testo normale") { pendingCommand = .setHeading(0) }
                } label: {
                    Image(systemName: "textformat.size")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 34, height: 32)
                }

                Menu {
                    Button("Predefinito") { pendingCommand = .setTextColor(.label) }
                    Button("Rosso") { pendingCommand = .setTextColor(.systemRed) }
                    Button("Blu") { pendingCommand = .setTextColor(.systemBlue) }
                    Button("Verde") { pendingCommand = .setTextColor(.systemGreen) }
                    Button("Arancione") { pendingCommand = .setTextColor(.systemOrange) }
                    Button("Viola") { pendingCommand = .setTextColor(.systemPurple) }
                } label: {
                    Image(systemName: "paintpalette")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 34, height: 32)
                }

                Menu {
                    Button("Nessuno") { pendingCommand = .setHighlight(nil) }
                    Button("Giallo") { pendingCommand = .setHighlight(UIColor.systemYellow.withAlphaComponent(0.38)) }
                    Button("Verde") { pendingCommand = .setHighlight(UIColor.systemGreen.withAlphaComponent(0.28)) }
                    Button("Rosa") { pendingCommand = .setHighlight(UIColor.systemPink.withAlphaComponent(0.28)) }
                    Button("Azzurro") { pendingCommand = .setHighlight(UIColor.systemCyan.withAlphaComponent(0.28)) }
                } label: {
                    Image(systemName: "highlighter")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 34, height: 32)
                }

                Divider().frame(height: 18)

                toolbarIcon("list.bullet") { pendingCommand = .insertBullet }
                toolbarIcon("checklist") { pendingCommand = .insertChecklist }

                Menu {
                    Button("Allinea a sinistra") { pendingCommand = .setAlignment(.left) }
                    Button("Centra") { pendingCommand = .setAlignment(.center) }
                    Button("Allinea a destra") { pendingCommand = .setAlignment(.right) }
                } label: {
                    Image(systemName: "text.alignleft")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 34, height: 32)
                }

                Divider().frame(height: 18)

                toolbarIcon("tablecells") { showTableSheet = true }
                toolbarIcon("calendar.badge.plus") { showDateBoxSheet = true }
                PhotosPicker(selection: $selectedPhotoItem, matching: .images) {
                    Image(systemName: "photo")
                        .font(.subheadline.weight(.semibold))
                        .frame(width: 34, height: 32)
                }
                toolbarIcon("face.smiling") { showSymbolPicker = true }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
        }
        .liquidGlassToolbarBar()
    }

    private func toolbarIcon(_ name: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: name)
                .font(.subheadline.weight(.semibold))
                .frame(width: 34, height: 32)
        }
        .buttonStyle(.plain)
    }
}
