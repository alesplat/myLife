# myLife Android (Native Kotlin + Jetpack Compose — Material 3 Expressive)

Versione nativa Android di **myLife**, costruita in **Kotlin + Jetpack Compose** con stile **Material 3 Expressive puro** (`MaterialExpressiveTheme`, `MotionScheme.expressive()`, forme arrotondate/pill espressive, gerarchia tonale dei surface container sulle 14 palette colore di myLife) e compatibile al 100% con il file di sincronizzazione Google Drive (`giorno-sync.json`) di Web (`main`), PC (`pc`) e iOS (`ios`).

## Struttura dei branch del repository
- `main` — Web App / PWA stabile
- `dev` — Sviluppo Web App / PWA
- `pc` — App Desktop Windows (Tauri)
- `ios` — App Nativa iOS 26/27 (SwiftUI Liquid Glass)
- `android` — App Nativa Android (Kotlin + Compose Material 3 Expressive, questo branch)

## Come scaricare e installare l'APK
1. Apri la scheda **Actions** su GitHub → workflow **Build myLife Android (.apk)**.
2. Apri l'ultima run verde del branch `android` e scarica l'artifact **`myLife-Android-apk`**.
3. Estrai **`myLife-Android.apk`** sul tuo telefono Android e aprilo per installarlo.
