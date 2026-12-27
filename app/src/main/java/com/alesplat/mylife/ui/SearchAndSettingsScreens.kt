package com.alesplat.mylife.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.models.*
import com.alesplat.mylife.services.NoteHtmlCodec
import com.alesplat.mylife.theme.ThemePalette

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    var query by remember { mutableStateOf("") }
    var allEnvs by remember { mutableStateOf(false) }

    val q = query.trim().lowercase()
    val matchingNotes = remember(q, allEnvs, state.notes, state.activeEnvironmentId) {
        if (q.isEmpty()) emptyList() else state.notes.filter { n ->
            !n.isDeleted &&
                (allEnvs || n.resolvedEnvironmentId == state.activeEnvironmentId) &&
                (n.title.lowercase().contains(q) || NoteHtmlCodec.plainText(n.contentHtml).lowercase().contains(q))
        }.sortedByDescending { it.updatedAt }
    }
    val matchingEvents = remember(q, state.calendarEvents) {
        if (q.isEmpty()) emptyList() else state.visibleCalendarEvents.filter { ev ->
            ev.title.lowercase().contains(q) || (ev.organizer?.lowercase()?.contains(q) == true)
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Cerca", style = MaterialTheme.typography.headlineMedium) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(top = padding.calculateTopPadding(), start = 14.dp, end = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("Cerca note, checklist, eventi…") },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) { Icon(Icons.Filled.Close, contentDescription = "Pulisci") }
                    }
                },
                shape = CircleShape,
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text("Cerca in tutti gli ambienti", style = MaterialTheme.typography.bodyMedium)
                Switch(checked = allEnvs, onCheckedChange = { allEnvs = it })
            }

            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(bottom = 96.dp)) {
                if (matchingNotes.isNotEmpty()) {
                    item { Text("Note (${matchingNotes.size})", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
                    items(matchingNotes, key = { it.id }) { note ->
                        ElevatedCard(
                            onClick = { viewModel.openNote(note.id) },
                            shape = RoundedCornerShape(20.dp),
                        ) {
                            Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(note.displayTitle, style = MaterialTheme.typography.titleMedium)
                                Text(NoteHtmlCodec.plainText(note.contentHtml), style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
                if (matchingEvents.isNotEmpty()) {
                    item { Text("Eventi (${matchingEvents.size})", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
                    items(matchingEvents, key = { it.id }) { ev ->
                        ElevatedCard(
                            onClick = { viewModel.openOrCreateNoteForEvent(ev) },
                            shape = RoundedCornerShape(20.dp),
                        ) {
                            Column(modifier = Modifier.fillMaxWidth().padding(14.dp)) {
                                Text(ev.title, style = MaterialTheme.typography.titleMedium)
                                Text("${DateHelpers.italianShortDate(ev.dateIso)} • ${ev.startTime}", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    val context = LocalContext.current

    var googleClientId by remember(state.oauthConfig) { mutableStateOf(state.oauthConfig.googleClientId) }
    var msClientId by remember(state.oauthConfig) { mutableStateOf(state.oauthConfig.microsoftClientId) }
    var workerUrl by remember(state.oauthConfig) { mutableStateOf(state.oauthConfig.oauthWorkerUrl) }
    var geminiKey by remember { mutableStateOf(viewModel.localStore.loadApiKey(AIProvider.GEMINI)) }
    var groqKey by remember { mutableStateOf(viewModel.localStore.loadApiKey(AIProvider.GROQ)) }
    var showNewEnv by remember { mutableStateOf(false) }
    var newEnvName by remember { mutableStateOf("") }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Impostazioni", style = MaterialTheme.typography.headlineMedium) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
    ) { padding ->
        LazyColumn(
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = padding.calculateTopPadding() + 8.dp, bottom = 100.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // 1. Account & Google Drive
            item {
                ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Google Drive e Calendari", style = MaterialTheme.typography.titleMedium)
                        if (state.authStatus.google.connected) {
                            Text(state.authStatus.google.email ?: "Account Google connesso", style = MaterialTheme.typography.bodyMedium)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { viewModel.syncNow(false); viewModel.refreshCalendars() }, shape = CircleShape) { Text("Sincronizza") }
                                OutlinedButton(onClick = { viewModel.logout("google") }, shape = CircleShape) { Text("Disconnetti") }
                            }
                        } else {
                            Button(onClick = { viewModel.launchGoogleLogin(context) }, shape = CircleShape, modifier = Modifier.fillMaxWidth()) {
                                Icon(Icons.Filled.CloudUpload, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text("Accedi con Google Drive")
                            }
                        }

                        HorizontalDivider()

                        if (state.authStatus.microsoft.connected) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(state.authStatus.microsoft.email ?: "Outlook / Teams connesso")
                                TextButton(onClick = { viewModel.logout("microsoft") }) { Text("Disconnetti") }
                            }
                        } else {
                            FilledTonalButton(onClick = { viewModel.launchMicrosoftLogin(context) }, shape = CircleShape, modifier = Modifier.fillMaxWidth()) {
                                Icon(Icons.Filled.Videocam, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text("Connetti Outlook / Teams")
                            }
                        }
                    }
                }
            }

            // 2. Google Calendars
            if (state.availableGoogleCalendars.isNotEmpty()) {
                item {
                    val selectedIds = (state.activeEnvironment.googleCalendars ?: state.settings.googleCalendars).map { it.id }.toSet()
                    ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("Calendari in «${state.activeEnvironment.name}»", style = MaterialTheme.typography.titleMedium)
                            state.availableGoogleCalendars.forEach { cal ->
                                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.weight(1f)) {
                                        val c = cal.backgroundColor?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() } ?: MaterialTheme.colorScheme.primary
                                        Box(modifier = Modifier.size(10.dp).clip(CircleShape).background(c))
                                        Text(cal.summary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    Switch(checked = cal.id in selectedIds, onCheckedChange = { viewModel.toggleGoogleCalendar(cal.id, it) })
                                }
                            }
                        }
                    }
                }
            }

            // 3. Environments
            item {
                ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Ambienti di lavoro", style = MaterialTheme.typography.titleMedium)
                        state.settings.environments.forEach { env ->
                            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(env.name, style = MaterialTheme.typography.bodyLarge)
                                RadioButton(selected = env.id == state.activeEnvironmentId, onClick = { viewModel.switchEnvironment(env.id) })
                            }
                        }
                        FilledTonalButton(onClick = { showNewEnv = true }, shape = CircleShape) {
                            Icon(Icons.Filled.Add, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Nuovo ambiente")
                        }
                    }
                }
            }

            // 4. Material 3 Expressive Theme
            item {
                ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Aspetto Material 3 Expressive", style = MaterialTheme.typography.titleMedium)
                        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Tema scuro")
                            Switch(
                                checked = state.isDarkTheme,
                                onCheckedChange = { dark ->
                                    viewModel.updateActiveEnvPreferences { it.copy(theme = if (dark) ThemeMode.DARK else ThemeMode.LIGHT) }
                                },
                            )
                        }
                        Text("Colore Giornata", style = MaterialTheme.typography.labelLarge)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            listOf(SectionColorKey.SAGE, SectionColorKey.BLUE, SectionColorKey.TERRACOTTA, SectionColorKey.LAVENDER, SectionColorKey.TEAL, SectionColorKey.INDIGO, SectionColorKey.CORAL).forEach { key ->
                                val pal = ThemePalette.palette(key)
                                FilledIconToggleButton(
                                    checked = (state.activeEnvironment.preferences?.giornataColor ?: SectionColorKey.SAGE) == key,
                                    onCheckedChange = { viewModel.updateActiveEnvPreferences { it.copy(giornataColor = key) } },
                                    modifier = Modifier.size(34.dp),
                                    shape = CircleShape,
                                    colors = IconButtonDefaults.filledIconToggleButtonColors(containerColor = pal.dot, checkedContainerColor = pal.dot),
                                ) {
                                    if ((state.activeEnvironment.preferences?.giornataColor ?: SectionColorKey.SAGE) == key) {
                                        Icon(Icons.Filled.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 5. AI & Audio Keys
            item {
                ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Assistente AI e Audio", style = MaterialTheme.typography.titleMedium)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            AIProvider.entries.forEach { p ->
                                FilterChip(
                                    selected = state.aiPreferences.provider == p,
                                    onClick = { viewModel.updateSettings { s -> s.copy(aiPreferences = state.aiPreferences.copy(provider = p, updatedAt = DateHelpers.nowIso())) } },
                                    label = { Text("AI: ${p.label}") },
                                    shape = CircleShape,
                                )
                            }
                        }
                        OutlinedTextField(
                            value = geminiKey,
                            onValueChange = { geminiKey = it; viewModel.localStore.saveApiKey(AIProvider.GEMINI, it) },
                            label = { Text("Google Gemini API Key") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = groqKey,
                            onValueChange = { groqKey = it; viewModel.localStore.saveApiKey(AIProvider.GROQ, it) },
                            label = { Text("Groq API Key (AI + Whisper Audio)") },
                            visualTransformation = PasswordVisualTransformation(),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            // 6. OAuth Config
            item {
                ElevatedCard(shape = RoundedCornerShape(26.dp), modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Configurazione OAuth", style = MaterialTheme.typography.titleMedium)
                        OutlinedTextField(value = googleClientId, onValueChange = { googleClientId = it }, label = { Text("Google OAuth Client ID") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = msClientId, onValueChange = { msClientId = it }, label = { Text("Microsoft Client ID (opzionale)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = workerUrl, onValueChange = { workerUrl = it }, label = { Text("OAuth Worker URL") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        Button(
                            onClick = { viewModel.updateOAuthConfig(OAuthConfig(googleClientId, msClientId, workerUrl)) },
                            shape = CircleShape,
                        ) { Text("Salva OAuth") }
                    }
                }
            }
        }
    }

    if (showNewEnv) {
        AlertDialog(
            onDismissRequest = { showNewEnv = false },
            title = { Text("Nuovo ambiente") },
            text = { OutlinedTextField(value = newEnvName, onValueChange = { newEnvName = it }, label = { Text("Nome ambiente") }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = { viewModel.createEnvironment(newEnvName); newEnvName = ""; showNewEnv = false }) { Text("Crea") }
            },
            dismissButton = { TextButton(onClick = { showNewEnv = false }) { Text("Annulla") } },
        )
    }
}
