import SwiftUI
import UniformTypeIdentifiers

struct AIAssistSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let noteTitle: String
    let contextText: String
    let isSelection: Bool
    let onInsert: (String) -> Void

    @State private var customPrompt = ""
    @State private var outputText = ""
    @State private var isLoading = false
    @State private var errorMsg: String?

    var body: some View {
        NavigationStack {
            Form {
                Section(isSelection ? "Contesto: testo selezionato" : "Contesto: intera nota (\(noteTitle.isEmpty ? "Senza titolo" : noteTitle))") {
                    Text(contextText.isEmpty ? "(Nota vuota)" : String(contextText.prefix(220)))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(4)
                }

                Section("Azioni rapide") {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
                        ForEach(AIQuickAction.allCases) { action in
                            Button {
                                runAI(instruction: action.prompt)
                            } label: {
                                Label(action.rawValue, systemImage: action.systemImage)
                                    .font(.caption.weight(.semibold))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                                    .liquidGlassCard(cornerRadius: 14, interactive: true)
                            }
                            .buttonStyle(.plain)
                            .disabled(isLoading)
                        }
                    }
                    .listRowBackground(Color.clear)
                }

                Section("Prompt personalizzato") {
                    TextField("Chiedi qualsiasi cosa su questa nota…", text: $customPrompt, axis: .vertical)
                        .lineLimit(2...5)
                    Button {
                        runAI(instruction: customPrompt)
                    } label: {
                        HStack {
                            if isLoading { ProgressView().controlSize(.small) }
                            Text(isLoading ? "Elaborazione…" : "Invia a \(store.aiPreferences.provider.label)")
                        }
                    }
                    .disabled(isLoading || customPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }

                if let errorMsg {
                    Section {
                        Text(errorMsg).font(.caption).foregroundStyle(.red)
                    }
                }

                if !outputText.isEmpty {
                    Section("Risposta AI") {
                        Text(outputText)
                            .font(.subheadline)
                            .textSelection(.enabled)
                        Button {
                            onInsert(outputText)
                            dismiss()
                        } label: {
                            Label("Inserisci nella nota", systemImage: "text.insert")
                                .font(.subheadline.weight(.semibold))
                        }
                    }
                }
            }
            .navigationTitle("Assistente AI")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
            }
        }
    }

    private func runAI(instruction: String) {
        errorMsg = nil
        isLoading = true
        Task {
            do {
                let result = try await AIService.shared.runPrompt(
                    instruction: instruction,
                    contextText: contextText,
                    preferences: store.aiPreferences
                )
                outputText = result
            } catch {
                errorMsg = error.localizedDescription
            }
            isLoading = false
        }
    }
}

struct AudioTranscribeSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    let onInsert: (String) -> Void

    @State private var audioService = AudioTranscriptionService()
    @State private var showFileImporter = false
    @State private var transcript = ""
    @State private var localError: String?

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                VStack(spacing: 12) {
                    ZStack {
                        Circle()
                            .fill(audioService.isRecording ? Color.red.opacity(0.2) : Color.accentColor.opacity(0.16))
                            .frame(width: 96, height: 96)
                        Button {
                            Task {
                                if audioService.isRecording {
                                    if let url = audioService.stopRecording() {
                                        await runTranscription(url: url)
                                    }
                                } else {
                                    _ = await audioService.startRecording()
                                }
                            }
                        } label: {
                            Image(systemName: audioService.isRecording ? "stop.fill" : "mic.fill")
                                .font(.largeTitle)
                                .foregroundStyle(.white)
                                .frame(width: 72, height: 72)
                                .background(audioService.isRecording ? Color.red : Color.accentColor, in: Circle())
                        }
                        .disabled(audioService.isTranscribing)
                    }

                    Text(audioService.isRecording
                         ? String(format: "Registrazione in corso… %02d:%02d", Int(audioService.recordingDuration) / 60, Int(audioService.recordingDuration) % 60)
                         : (audioService.isTranscribing ? "Trascrizione in corso con \(store.aiPreferences.audioProvider.label)…" : "Tocca il microfono per registrare"))
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)

                    Button {
                        showFileImporter = true
                    } label: {
                        Label("Importa file audio (m4a, mp3, wav)", systemImage: "doc.badge.plus")
                            .font(.subheadline)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                            .liquidGlassCapsule()
                    }
                    .disabled(audioService.isRecording || audioService.isTranscribing)
                }
                .padding(.top, 12)

                if let err = localError ?? audioService.errorMessage {
                    Text(err)
                        .font(.caption)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal)
                }

                if !transcript.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Trascrizione")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.secondary)
                        ScrollView {
                            Text(transcript)
                                .font(.body)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .textSelection(.enabled)
                        }
                        .frame(maxHeight: 220)
                        .padding(12)
                        .liquidGlassCard(cornerRadius: 16)

                        Button {
                            onInsert(transcript)
                            dismiss()
                        } label: {
                            Label("Inserisci nella nota", systemImage: "text.insert")
                                .font(.headline)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .liquidGlassCapsule(tint: .accentColor)
                        }
                    }
                    .padding(.horizontal)
                }

                Spacer()
            }
            .navigationTitle("Trascrivi Audio")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
            }
            .fileImporter(isPresented: $showFileImporter, allowedContentTypes: [.audio]) { result in
                if case .success(let url) = result {
                    let granted = url.startAccessingSecurityScopedResource()
                    Task {
                        defer { if granted { url.stopAccessingSecurityScopedResource() } }
                        await runTranscription(url: url)
                    }
                }
            }
        }
    }

    private func runTranscription(url: URL) async {
        localError = nil
        do {
            transcript = try await audioService.transcribe(fileURL: url, preferences: store.aiPreferences)
        } catch {
            localError = error.localizedDescription
        }
    }
}
