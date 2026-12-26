# myLife iOS (Native SwiftUI — iOS 26/27 Liquid Glass)

Versione nativa iOS di **myLife**, progettata con lo stile **Liquid Glass** di iOS 26/27 (`glassEffect`, `GlassEffectContainer`, TabView flottante con tab Ricerca integrata e `tabBarMinimizeBehavior(.onScrollDown)`) e compatibile al 100% con il formato di sincronizzazione Google Drive (`giorno-sync.json`) della web app (`main`) e della versione PC (`pc`).

## Struttura dei branch del repository
- `main` — Web App / PWA stabile
- `dev` — Sviluppo Web App / PWA
- `pc` — App Desktop Windows (Tauri)
- `ios` — App Nativa iOS SwiftUI (questo branch)

## Funzionalità incluse
- **Giornata**: feed cronologico (Giorno / Settimana / Mese), filtro giorni vuoti, selettore data rapido, schede eventi Google Calendar & Outlook/Teams con link riunione, partecipanti e creazione rapida della nota collegata.
- **Note e Sezioni**: sezioni personalizzate con le 14 palette colore di myLife, note fissate, Cestino con ripristino/svuotamento, copie sincronizzate (`syncGroupId`) e cronologia versioni locale.
- **Editor Rich Text 100% nativo UIKit/SwiftUI**: tastiera iOS nativa (selezione parole, Backspace prolungato, maiuscole automatiche), barra multifunzione Liquid Glass (Grassetto, Corsivo, Sottolineato, Barrato, Titoli H1/H2, Colori testo, Evidenziatore, Elenchi puntati e Checklist, Allineamento, Tabelle, Box Data, Immagini da libreria foto, Simboli, Annulla/Ripeti), pulsante flottante Torna su / Vai giù, esportazione Markdown.
- **To-Do**: bacheca a stati (*Da fare*, *In corso*, *Completato*), priorità, scadenze, categorie/bucket personalizzati e checklist interattive.
- **Ricerca globale**: ricerca istantanea su note, checklist ed eventi calendario (ambiente corrente o tutti gli ambienti).
- **Assistente AI & Trascrizione Audio**: supporto diretto a Google Gemini e Groq (chiavi salvate nel Keychain iOS) + registrazione vocale (`AVAudioRecorder`) e importazione file audio con Groq Whisper / Gemini.
- **Ambienti e Sincronizzazione Google Drive**: ambienti separati (*Lavoro*, *Casa*, personalizzati), temi Chiaro/Scuro, sincronizzazione bidirezionale con `giorno-sync.json` su Google Drive `appDataFolder`.

## Come installare su iPhone senza Mac
1. Vai nella scheda **Actions** di GitHub → workflow **Build myLife iOS (.ipa)**.
2. Apri l'ultima run verde del branch `ios` e scarica l'artifact **`myLife-iOS-unsigned-ipa`**.
3. Decomprimi lo zip per ottenere **`myLife-iOS-unsigned.ipa`**.
4. Installa il file `.ipa` sul tuo iPhone tramite **AltStore**, **SideStore** o **Sideloadly** con il tuo Apple ID.
