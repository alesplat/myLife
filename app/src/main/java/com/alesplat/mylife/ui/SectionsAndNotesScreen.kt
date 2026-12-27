package com.alesplat.mylife.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.models.SectionColorKey
import com.alesplat.mylife.models.SectionItem
import com.alesplat.mylife.services.NoteHtmlCodec
import com.alesplat.mylife.theme.ThemePalette

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SectionsAndNotesScreen(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    var showNewSection by remember { mutableStateOf(false) }
    var editingSection by remember { mutableStateOf<SectionItem?>(null) }
    var showTrash by remember { mutableStateOf(false) }

    if (state.openSectionId != null) {
        SectionNotesListScreen(sectionId = state.openSectionId!!, viewModel = viewModel)
        return
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Note e Sezioni", style = MaterialTheme.typography.headlineMedium) },
                actions = { EnvironmentAndSyncActions(viewModel) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showNewSection = true },
                icon = { Icon(Icons.Filled.CreateNewFolder, contentDescription = null) },
                text = { Text("Nuova sezione") },
                shape = RoundedCornerShape(22.dp),
                containerColor = MaterialTheme.colorScheme.primaryContainer,
                contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(top = padding.calculateTopPadding(), start = 14.dp, end = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (state.customSectionsInActiveEnv.isEmpty()) {
                ElevatedCard(
                    shape = RoundedCornerShape(26.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(Icons.Outlined.FolderOpen, contentDescription = null, modifier = Modifier.size(36.dp), tint = MaterialTheme.colorScheme.primary)
                        Text("Nessuna sezione in ${state.activeEnvironment.name}", style = MaterialTheme.typography.titleMedium)
                        Text("Crea una sezione per organizzare progetti e appunti.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.weight(1f, fill = false),
                ) {
                    items(state.customSectionsInActiveEnv, key = { it.id }) { sec ->
                        val pal = ThemePalette.palette(sec.color)
                        val count = state.notesInSection(sec.id).size
                        var menuOpen by remember { mutableStateOf(false) }

                        ElevatedCard(
                            onClick = { viewModel.openSection(sec.id) },
                            shape = RoundedCornerShape(24.dp),
                            colors = CardDefaults.elevatedCardColors(containerColor = pal.subtle(state.isDarkTheme)),
                        ) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Box(modifier = Modifier.size(14.dp).clip(CircleShape).background(pal.dot))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Surface(color = pal.container(state.isDarkTheme), shape = CircleShape) {
                                            Text(
                                                "$count",
                                                style = MaterialTheme.typography.labelMedium,
                                                color = pal.onContainer(state.isDarkTheme),
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                            )
                                        }
                                        Box {
                                            IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(26.dp)) {
                                                Icon(Icons.Filled.MoreVert, contentDescription = "Opzioni", modifier = Modifier.size(16.dp))
                                            }
                                            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                                                DropdownMenuItem(text = { Text("Modifica") }, onClick = { menuOpen = false; editingSection = sec })
                                                DropdownMenuItem(text = { Text("Elimina") }, onClick = { menuOpen = false; viewModel.deleteSection(sec.id) })
                                            }
                                        }
                                    }
                                }
                                Text(sec.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                Text(if (count == 1) "1 nota" else "$count note", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }

            // Trash card
            ElevatedCard(
                onClick = { showTrash = true },
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(Icons.Outlined.Delete, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Cestino", style = MaterialTheme.typography.titleMedium)
                        Text("${state.trashedNotes.size} note eliminate", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Icon(Icons.Filled.ChevronRight, contentDescription = null)
                }
            }
        }
    }

    if (showNewSection) {
        SectionDialog(
            title = "Nuova sezione",
            initialName = "",
            initialColor = SectionColorKey.BLUE,
            onDismiss = { showNewSection = false },
            onSave = { name, color ->
                viewModel.createSection(name, color)
                showNewSection = false
            },
        )
    }

    editingSection?.let { sec ->
        SectionDialog(
            title = "Modifica sezione",
            initialName = sec.name,
            initialColor = sec.color,
            onDismiss = { editingSection = null },
            onSave = { name, color ->
                viewModel.updateSection(sec.id, name, color)
                editingSection = null
            },
        )
    }

    if (showTrash) {
        ModalBottomSheet(onDismissRequest = { showTrash = false }) {
            Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("Cestino", style = MaterialTheme.typography.headlineSmall)
                    if (state.trashedNotes.isNotEmpty()) {
                        TextButton(onClick = { viewModel.emptyTrash() }) { Text("Svuota", color = MaterialTheme.colorScheme.error) }
                    }
                }
                if (state.trashedNotes.isEmpty()) {
                    Text("Il Cestino è vuoto.", modifier = Modifier.padding(vertical = 24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    state.trashedNotes.forEach { note ->
                        ListItem(
                            headlineContent = { Text(note.displayTitle) },
                            trailingContent = {
                                Row {
                                    TextButton(onClick = { viewModel.restoreNoteFromTrash(note.id) }) { Text("Ripristina") }
                                    IconButton(onClick = { viewModel.purgeNotePermanently(note.id) }) {
                                        Icon(Icons.Filled.DeleteForever, contentDescription = "Elimina", tint = MaterialTheme.colorScheme.error)
                                    }
                                }
                            },
                        )
                    }
                }
                Spacer(Modifier.height(20.dp))
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SectionNotesListScreen(sectionId: String, viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    val section = state.sections.firstOrNull { it.id == sectionId }
    val notes = state.notesInSection(sectionId)

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text(section?.name ?: "Sezione", style = MaterialTheme.typography.headlineSmall) },
                navigationIcon = {
                    IconButton(onClick = { viewModel.openSection(null) }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Indietro")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { viewModel.createNote(sectionId = sectionId) },
                icon = { Icon(Icons.Filled.Edit, contentDescription = null) },
                text = { Text("Nuova nota") },
                shape = RoundedCornerShape(22.dp),
            )
        },
    ) { padding ->
        LazyColumn(
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = padding.calculateTopPadding() + 8.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (notes.isEmpty()) {
                item {
                    ElevatedCard(shape = RoundedCornerShape(24.dp), modifier = Modifier.fillMaxWidth()) {
                        Column(modifier = Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("Nessuna nota in questa sezione", style = MaterialTheme.typography.titleMedium)
                            Text("Tocca «Nuova nota» per iniziare.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            } else {
                items(notes, key = { it.id }) { note ->
                    var menuOpen by remember { mutableStateOf(false) }
                    ElevatedCard(
                        onClick = { viewModel.openNote(note.id) },
                        shape = RoundedCornerShape(22.dp),
                        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.weight(1f)) {
                                    if (note.isPinned) Icon(Icons.Filled.PushPin, contentDescription = null, modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
                                    Text(note.displayTitle, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                                Box {
                                    IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(28.dp)) {
                                        Icon(Icons.Filled.MoreVert, contentDescription = "Azioni", modifier = Modifier.size(18.dp))
                                    }
                                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                                        DropdownMenuItem(
                                            text = { Text(if (note.isPinned) "Rimuovi fissaggio" else "Fissa in alto") },
                                            onClick = { menuOpen = false; viewModel.patchNote(note.id) { it.copy(pinned = !note.isPinned) } },
                                        )
                                        DropdownMenuItem(
                                            text = { Text("Sposta nel Cestino") },
                                            onClick = { menuOpen = false; viewModel.moveNoteToTrash(note.id) },
                                        )
                                    }
                                }
                            }
                            val preview = NoteHtmlCodec.plainText(note.contentHtml)
                            if (preview.isNotBlank()) {
                                Text(preview, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionDialog(
    title: String,
    initialName: String,
    initialColor: SectionColorKey,
    onDismiss: () -> Unit,
    onSave: (String, SectionColorKey) -> Unit,
) {
    var name by remember { mutableStateOf(initialName) }
    var color by remember { mutableStateOf(initialColor) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Nome sezione") }, singleLine = true)
                LazyVerticalGrid(
                    columns = GridCells.Fixed(7),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.height(84.dp),
                ) {
                    items(SectionColorKey.entries) { key ->
                        val pal = ThemePalette.palette(key)
                        Box(
                            modifier = Modifier
                                .size(32.dp)
                                .clip(CircleShape)
                                .background(pal.dot)
                                .then(if (color == key) Modifier.border(3.dp, MaterialTheme.colorScheme.onSurface, CircleShape) else Modifier)
                                .clickable { color = key },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (color == key) Icon(Icons.Filled.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(name, color) }, enabled = name.isNotBlank()) { Text("Salva") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Annulla") } },
    )
}
