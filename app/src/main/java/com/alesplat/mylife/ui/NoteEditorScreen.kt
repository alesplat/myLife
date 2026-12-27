package com.alesplat.mylife.ui

import android.Manifest
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.models.DateHelpers
import com.alesplat.mylife.models.TodoStatus
import com.alesplat.mylife.services.AIQuickAction
import com.alesplat.mylife.services.NoteHtmlCodec
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteEditorScreen(
    noteId: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val note = state.notes.firstOrNull { it.id == noteId } ?: return
    val section = state.sections.firstOrNull { it.id == note.sectionId }

    var titleDraft by remember(noteId) { mutableStateOf(note.title) }
    var bodyDraft by remember(noteId) { mutableStateOf(NoteHtmlCodec.plainText(note.contentHtml)) }
    val scrollState = rememberScrollState(0)

    var showMoreMenu by remember { mutableStateOf(false) }
    var showAISheet by remember { mutableStateOf(false) }
    var showAudioSheet by remember { mutableStateOf(false) }
    var showTableDialog by remember { mutableStateOf(false) }
    var showDateBoxDialog by remember { mutableStateOf(false) }
    var showHistorySheet by remember { mutableStateOf(false) }
    var showSyncSheet by remember { mutableStateOf(false) }
    var showSymbolsSheet by remember { mutableStateOf(false) }

    // Always open note scrolled to the very top
    LaunchedEffect(noteId) {
        scrollState.scrollTo(0)
    }

    DisposableEffect(noteId) {
        onDispose {
            viewModel.patchNote(noteId, recordHistory = true) { it }
        }
    }

    fun commitBody(newText: String) {
        bodyDraft = newText
        val html = NoteHtmlCodec.htmlFromPlainText(newText)
        viewModel.patchNote(noteId) { it.copy(contentHtml = html) }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(section?.name ?: "Giornata", style = MaterialTheme.typography.titleMedium)
                        Text(DateHelpers.italianShortDate(note.dateIso), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Indietro")
                    }
                },
                actions = {
                    IconButton(onClick = { showAISheet = true }) {
                        Icon(Icons.Filled.AutoAwesome, contentDescription = "Assistente AI")
                    }
                    IconButton(onClick = { showAudioSheet = true }) {
                        Icon(Icons.Filled.Mic, contentDescription = "Trascrivi audio")
                    }
                    Box {
                        IconButton(onClick = { showMoreMenu = true }) {
                            Icon(Icons.Filled.MoreVert, contentDescription = "Altre azioni")
                        }
                        DropdownMenu(expanded = showMoreMenu, onDismissRequest = { showMoreMenu = false }) {
                            DropdownMenuItem(
                                text = { Text(if (note.isPinned) "Rimuovi fissaggio" else "Fissa in alto") },
                                onClick = { showMoreMenu = false; viewModel.patchNote(noteId) { it.copy(pinned = !note.isPinned) } },
                            )
                            DropdownMenuItem(
                                text = { Text(if (note.todoStatus == null) "Aggiungi a To-Do" else "Rimuovi da To-Do") },
                                onClick = {
                                    showMoreMenu = false
                                    viewModel.patchNote(noteId) { it.copy(todoStatus = if (it.todoStatus == null) TodoStatus.TODO else null) }
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Cronologia versioni") },
                                onClick = {
                                    showMoreMenu = false
                                    viewModel.patchNote(noteId, recordHistory = true) { it }
                                    showHistorySheet = true
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Copie sincronizzate") },
                                onClick = { showMoreMenu = false; showSyncSheet = true },
                            )
                            DropdownMenuItem(
                                text = { Text("Esporta / Condividi Markdown") },
                                onClick = {
                                    showMoreMenu = false
                                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(Intent.EXTRA_SUBJECT, note.displayTitle)
                                        putExtra(Intent.EXTRA_TEXT, NoteHtmlCodec.markdownExport(note))
                                    }
                                    context.startActivity(Intent.createChooser(shareIntent, "Condividi nota"))
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Sposta nel Cestino", color = MaterialTheme.colorScheme.error) },
                                onClick = { showMoreMenu = false; viewModel.moveNoteToTrash(noteId) },
                            )
                        }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        floatingActionButton = {
            if (scrollState.maxValue > 300) {
                val atTop = scrollState.value < scrollState.maxValue / 2
                SmallFloatingActionButton(
                    onClick = {
                        scope.launch {
                            scrollState.animateScrollTo(if (atTop) scrollState.maxValue else 0)
                        }
                    },
                    shape = CircleShape,
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                ) {
                    Icon(
                        if (atTop) Icons.Filled.ArrowDownward else Icons.Filled.ArrowUpward,
                        contentDescription = if (atTop) "Vai in fondo" else "Torna in alto",
                    )
                }
            }
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .imePadding(),
        ) {
            // Expressive Pill Formatting Toolbar
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                shape = CircleShape,
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
            ) {
                Row(
                    modifier = Modifier
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { commitBody("$bodyDraft\n# ") }) { Icon(Icons.Filled.Title, contentDescription = "Titolo") }
                    IconButton(onClick = { commitBody("$bodyDraft\n• ") }) { Icon(Icons.Filled.FormatListBulleted, contentDescription = "Elenco") }
                    IconButton(onClick = { commitBody("$bodyDraft\n☐ ") }) { Icon(Icons.Filled.CheckBox, contentDescription = "Checklist") }
                    IconButton(onClick = { showTableDialog = true }) { Icon(Icons.Filled.TableChart, contentDescription = "Tabella") }
                    IconButton(onClick = { showDateBoxDialog = true }) { Icon(Icons.Filled.EventNote, contentDescription = "Box data") }
                    IconButton(onClick = { showSymbolsSheet = true }) { Icon(Icons.Filled.EmojiSymbols, contentDescription = "Simboli") }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(scrollState)
                    .padding(horizontal = 18.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                BasicTextField(
                    value = titleDraft,
                    onValueChange = {
                        titleDraft = it
                        viewModel.patchNote(noteId) { n -> n.copy(title = it) }
                    },
                    textStyle = TextStyle(
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = 24.sp,
                        fontWeight = FontWeight.Bold,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    decorationBox = { inner ->
                        if (titleDraft.isEmpty()) {
                            Text("Titolo della nota…", style = MaterialTheme.typography.headlineSmall, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f))
                        }
                        inner()
                    },
                    modifier = Modifier.fillMaxWidth(),
                )

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

                BasicTextField(
                    value = bodyDraft,
                    onValueChange = { commitBody(it) },
                    textStyle = TextStyle(
                        color = MaterialTheme.colorScheme.onBackground,
                        fontSize = (note.defaultFontSize ?: state.settings.defaultNoteFontSize).sp,
                        lineHeight = ((note.defaultFontSize ?: state.settings.defaultNoteFontSize) * 1.55).sp,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    decorationBox = { inner ->
                        if (bodyDraft.isEmpty()) {
                            Text("Inizia a scrivere…", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f))
                        }
                        inner()
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 420.dp),
                )
                Spacer(Modifier.height(120.dp))
            }
        }
    }

    if (showAISheet) {
        AIAssistBottomSheet(
            viewModel = viewModel,
            contextText = bodyDraft,
            onInsert = { text -> commitBody("$bodyDraft\n\n$text") },
            onDismiss = { showAISheet = false },
        )
    }

    if (showAudioSheet) {
        AudioTranscribeBottomSheet(
            viewModel = viewModel,
            onInsert = { text -> commitBody("$bodyDraft\n$text") },
            onDismiss = { showAudioSheet = false },
        )
    }

    if (showTableDialog) {
        var c1 by remember { mutableStateOf("Colonna 1") }
        var c2 by remember { mutableStateOf("Colonna 2") }
        var v1 by remember { mutableStateOf("") }
        var v2 by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showTableDialog = false },
            title = { Text("Inserisci tabella") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(value = c1, onValueChange = { c1 = it }, modifier = Modifier.weight(1f), singleLine = true)
                        OutlinedTextField(value = c2, onValueChange = { c2 = it }, modifier = Modifier.weight(1f), singleLine = true)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(value = v1, onValueChange = { v1 = it }, label = { Text("Cella 1") }, modifier = Modifier.weight(1f), singleLine = true)
                        OutlinedTextField(value = v2, onValueChange = { v2 = it }, label = { Text("Cella 2") }, modifier = Modifier.weight(1f), singleLine = true)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val html = NoteHtmlCodec.appendTableHtml(listOf(listOf(c1, c2), listOf(v1, v2)), note.contentHtml)
                    viewModel.patchNote(noteId) { it.copy(contentHtml = html) }
                    bodyDraft = NoteHtmlCodec.plainText(html)
                    showTableDialog = false
                }) { Text("Inserisci") }
            },
            dismissButton = { TextButton(onClick = { showTableDialog = false }) { Text("Annulla") } },
        )
    }

    if (showDateBoxDialog) {
        var boxTitle by remember { mutableStateOf("") }
        var boxBody by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showDateBoxDialog = false },
            title = { Text("Inserisci box data (${DateHelpers.italianShortDate(DateHelpers.todayIso())})") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = boxTitle, onValueChange = { boxTitle = it }, label = { Text("Titolo (opzionale)") }, singleLine = true)
                    OutlinedTextField(value = boxBody, onValueChange = { boxBody = it }, label = { Text("Appunti") }, minLines = 3)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val html = NoteHtmlCodec.appendDateBoxHtml(DateHelpers.todayIso(), boxTitle, boxBody, note.contentHtml)
                    viewModel.patchNote(noteId) { it.copy(contentHtml = html) }
                    bodyDraft = NoteHtmlCodec.plainText(html)
                    showDateBoxDialog = false
                }) { Text("Inserisci") }
            },
            dismissButton = { TextButton(onClick = { showDateBoxDialog = false }) { Text("Annulla") } },
        )
    }

    if (showHistorySheet) {
        val revisions = remember(noteId) { viewModel.localStore.loadRevisions(noteId) }
        ModalBottomSheet(onDismissRequest = { showHistorySheet = false }) {
            Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Cronologia versioni", style = MaterialTheme.typography.headlineSmall)
                if (revisions.isEmpty()) {
                    Text("Nessuna versione precedente.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    revisions.forEach { snap ->
                        ElevatedCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(snap.title.ifBlank { "Senza titolo" }, style = MaterialTheme.typography.titleSmall)
                                    Text(DateHelpers.formattedTime(snap.savedAt), style = MaterialTheme.typography.labelSmall)
                                }
                                Text(NoteHtmlCodec.plainText(snap.contentHtml).take(120), style = MaterialTheme.typography.bodySmall)
                                TextButton(onClick = {
                                    titleDraft = snap.title
                                    bodyDraft = NoteHtmlCodec.plainText(snap.contentHtml)
                                    viewModel.patchNote(noteId) { it.copy(title = snap.title, contentHtml = snap.contentHtml) }
                                    showHistorySheet = false
                                }) { Text("Ripristina questa versione") }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }

    if (showSyncSheet) {
        ModalBottomSheet(onDismissRequest = { showSyncSheet = false }) {
            Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Copie sincronizzate", style = MaterialTheme.typography.headlineSmall)
                if (!note.syncGroupId.isNullOrBlank()) {
                    TextButton(onClick = { viewModel.unlinkSyncedCopy(noteId); showSyncSheet = false }) {
                        Text("Scollega questa copia", color = MaterialTheme.colorScheme.error)
                    }
                }
                Text("Crea copia sincronizzata in:", style = MaterialTheme.typography.labelLarge)
                ListItem(
                    headlineContent = { Text("Giornata") },
                    leadingContent = { Icon(Icons.Outlined.Today, contentDescription = null) },
                    modifier = Modifier.fillMaxWidth(),
                    trailingContent = {
                        TextButton(onClick = { viewModel.createSyncedCopy(noteId, "giornata"); showSyncSheet = false }) { Text("Crea") }
                    },
                )
                state.customSectionsInActiveEnv.forEach { sec ->
                    ListItem(
                        headlineContent = { Text(sec.name) },
                        leadingContent = { Icon(Icons.Outlined.Folder, contentDescription = null) },
                        trailingContent = {
                            TextButton(onClick = { viewModel.createSyncedCopy(noteId, sec.id); showSyncSheet = false }) { Text("Crea") }
                        },
                    )
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }

    if (showSymbolsSheet) {
        val symbols = listOf("→", "←", "↔", "✓", "✗", "★", "•", "▸", "⚡", "📌", "🔥", "💡", "📅", "✅", "⚠️", "🎯", "📝", "🔗")
        ModalBottomSheet(onDismissRequest = { showSymbolsSheet = false }) {
            Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Inserisci simbolo", style = MaterialTheme.typography.titleMedium)
                symbols.chunked(6).forEach { row ->
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        row.forEach { sym ->
                            FilledTonalButton(onClick = { commitBody("$bodyDraft$sym"); showSymbolsSheet = false }, shape = CircleShape) {
                                Text(sym)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AIAssistBottomSheet(
    viewModel: AppViewModel,
    contextText: String,
    onInsert: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val state by viewModel.state.collectAsState()
    val scope = rememberCoroutineScope()
    var customPrompt by remember { mutableStateOf("") }
    var output by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }

    fun run(instruction: String) {
        error = null
        loading = true
        scope.launch {
            runCatching { viewModel.aiService.runPrompt(instruction, contextText, state.aiPreferences) }
                .onSuccess { output = it }
                .onFailure { error = it.message }
            loading = false
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Assistente AI (${state.aiPreferences.provider.label})", style = MaterialTheme.typography.headlineSmall)
            AIQuickAction.entries.chunked(2).forEach { pair ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    pair.forEach { action ->
                        FilledTonalButton(
                            onClick = { run(action.prompt) },
                            enabled = !loading,
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(16.dp),
                        ) { Text(action.label, maxLines = 1) }
                    }
                }
            }
            OutlinedTextField(
                value = customPrompt,
                onValueChange = { customPrompt = it },
                label = { Text("Prompt personalizzato") },
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { run(customPrompt) },
                enabled = !loading && customPrompt.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
                shape = CircleShape,
            ) {
                if (loading) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                else Text("Invia")
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            if (output.isNotBlank()) {
                ElevatedCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(output, style = MaterialTheme.typography.bodyMedium)
                        Button(onClick = { onInsert(output); onDismiss() }, shape = CircleShape) {
                            Text("Inserisci nella nota")
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AudioTranscribeBottomSheet(
    viewModel: AppViewModel,
    onInsert: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val state by viewModel.state.collectAsState()
    val scope = rememberCoroutineScope()
    var recording by remember { mutableStateOf(false) }
    var transcribing by remember { mutableStateOf(false) }
    var transcript by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            runCatching { viewModel.audioService.startRecording(); recording = true }
                .onFailure { error = it.message }
        } else {
            error = "Permesso microfono negato."
        }
    }

    ModalBottomSheet(onDismissRequest = {
        if (recording) viewModel.audioService.stopRecording()
        onDismiss()
    }) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Trascrivi Audio (${state.aiPreferences.audioProvider.label})", style = MaterialTheme.typography.headlineSmall)
            FilledIconButton(
                onClick = {
                    error = null
                    if (recording) {
                        val file = viewModel.audioService.stopRecording()
                        recording = false
                        if (file != null) {
                            transcribing = true
                            scope.launch {
                                runCatching { viewModel.audioService.transcribe(file, state.aiPreferences) }
                                    .onSuccess { transcript = it }
                                    .onFailure { error = it.message }
                                transcribing = false
                            }
                        }
                    } else {
                        permLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                modifier = Modifier.size(72.dp),
                shape = CircleShape,
                colors = IconButtonDefaults.filledIconButtonColors(
                    containerColor = if (recording) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
                ),
            ) {
                Icon(if (recording) Icons.Filled.Stop else Icons.Filled.Mic, contentDescription = "Registra", modifier = Modifier.size(34.dp))
            }
            Text(
                when {
                    recording -> "Registrazione in corso… Tocca per fermare e trascrivere"
                    transcribing -> "Trascrizione in corso…"
                    else -> "Tocca il microfono per registrare una nota vocale"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
            if (transcript.isNotBlank()) {
                ElevatedCard(shape = RoundedCornerShape(18.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(transcript, style = MaterialTheme.typography.bodyMedium)
                        Button(onClick = { onInsert(transcript); onDismiss() }, shape = CircleShape, modifier = Modifier.fillMaxWidth()) {
                            Text("Inserisci nella nota")
                        }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}
