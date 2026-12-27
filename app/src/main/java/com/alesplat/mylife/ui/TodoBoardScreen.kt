package com.alesplat.mylife.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.models.*
import com.alesplat.mylife.services.NoteHtmlCodec

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodoBoardScreen(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    var selectedStatus by remember { mutableStateOf(TodoStatus.TODO) }
    var selectedBucket by remember { mutableStateOf<String?>(null) }
    var showNewTodo by remember { mutableStateOf(false) }

    val filtered = state.todoNotesInActiveEnv.filter { note ->
        (note.todoStatus ?: TodoStatus.TODO) == selectedStatus &&
            (selectedBucket == null || note.todoBucket == selectedBucket)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("To-Do", style = MaterialTheme.typography.headlineMedium) },
                actions = { EnvironmentAndSyncActions(viewModel) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showNewTodo = true },
                icon = { Icon(Icons.Filled.AddTask, contentDescription = null) },
                text = { Text("Nuovo To-Do") },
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
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                TodoStatus.entries.forEachIndexed { idx, st ->
                    val count = state.todoNotesInActiveEnv.count { (it.todoStatus ?: TodoStatus.TODO) == st }
                    SegmentedButton(
                        selected = selectedStatus == st,
                        onClick = { selectedStatus = st },
                        shape = SegmentedButtonDefaults.itemShape(idx, TodoStatus.entries.size),
                        label = { Text("${st.label} ($count)", maxLines = 1) },
                    )
                }
            }

            if (state.todoBuckets.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(selected = selectedBucket == null, onClick = { selectedBucket = null }, label = { Text("Tutti") }, shape = CircleShape)
                    state.todoBuckets.forEach { b ->
                        FilterChip(selected = selectedBucket == b, onClick = { selectedBucket = b }, label = { Text(b) }, shape = CircleShape)
                    }
                }
            }

            LazyColumn(
                contentPadding = PaddingValues(bottom = 104.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (filtered.isEmpty()) {
                    item {
                        ElevatedCard(shape = RoundedCornerShape(24.dp), modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Text("Nessun elemento in «${selectedStatus.label}»", style = MaterialTheme.typography.titleMedium)
                                Text("Tocca «Nuovo To-Do» per creare un'attività.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                } else {
                    items(filtered, key = { it.id }) { note ->
                        TodoCard(note = note, viewModel = viewModel)
                    }
                }
            }
        }
    }

    if (showNewTodo) {
        var title by remember { mutableStateOf("") }
        var priority by remember { mutableStateOf(TodoPriority.MEDIUM) }
        var bucket by remember { mutableStateOf("") }
        var checklistLines by remember { mutableStateOf("") }

        AlertDialog(
            onDismissRequest = { showNewTodo = false },
            title = { Text("Nuovo To-Do") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("Titolo") }, singleLine = true)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        TodoPriority.entries.forEach { p ->
                            FilterChip(selected = priority == p, onClick = { priority = p }, label = { Text(p.label) }, shape = CircleShape)
                        }
                    }
                    OutlinedTextField(value = bucket, onValueChange = { bucket = it }, label = { Text("Categoria / Bucket (opzionale)") }, singleLine = true)
                    OutlinedTextField(value = checklistLines, onValueChange = { checklistLines = it }, label = { Text("Checklist (una voce per riga)") }, minLines = 3)
                }
            },
            confirmButton = {
                TextButton(
                    enabled = title.isNotBlank(),
                    onClick = {
                        val entries = checklistLines.lines().map { it.trim() }.filter { it.isNotEmpty() }.map { TodoChecklistEntry(text = it) }
                        val html = if (entries.isEmpty()) "<p></p>" else NoteHtmlCodec.checklistHtml(entries)
                        val b = bucket.trim()
                        if (b.isNotEmpty() && b !in state.todoBuckets) {
                            viewModel.updateActiveEnvPreferences { it.copy(todoBuckets = it.todoBuckets.orEmpty() + b) }
                        }
                        viewModel.createNote(
                            sectionId = "giornata",
                            dateIso = DateHelpers.todayIso(),
                            title = title.trim(),
                            contentHtml = html,
                            todoStatus = selectedStatus,
                            todoPriority = priority,
                            todoBucket = b.ifEmpty { null },
                            createdInTodo = true,
                            openAfter = false,
                        )
                        showNewTodo = false
                    },
                ) { Text("Crea") }
            },
            dismissButton = { TextButton(onClick = { showNewTodo = false }) { Text("Annulla") } },
        )
    }
}

@Composable
private fun TodoCard(note: NoteItem, viewModel: AppViewModel) {
    val checklist = remember(note.contentHtml) { NoteHtmlCodec.parseChecklist(note.contentHtml) }
    val priority = note.todoPriority ?: TodoPriority.MEDIUM
    var menuOpen by remember { mutableStateOf(false) }

    val priorityColor = when (priority) {
        TodoPriority.URGENT -> Color(0xFFD32F2F)
        TodoPriority.HIGH -> Color(0xFFEF6C00)
        TodoPriority.MEDIUM -> Color(0xFF1976D2)
        TodoPriority.LOW -> Color(0xFF607D8B)
    }

    ElevatedCard(
        onClick = { viewModel.openNote(note.id) },
        shape = RoundedCornerShape(24.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(
                    onClick = {
                        val next = if (note.todoStatus == TodoStatus.DONE) TodoStatus.TODO else TodoStatus.DONE
                        viewModel.patchNote(note.id) { it.copy(todoStatus = next) }
                    },
                    modifier = Modifier.size(30.dp),
                ) {
                    Icon(
                        if (note.todoStatus == TodoStatus.DONE) Icons.Filled.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
                        contentDescription = "Stato",
                        tint = if (note.todoStatus == TodoStatus.DONE) Color(0xFF2E7D32) else MaterialTheme.colorScheme.primary,
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        note.displayTitle,
                        style = MaterialTheme.typography.titleMedium,
                        textDecoration = if (note.todoStatus == TodoStatus.DONE) TextDecoration.LineThrough else TextDecoration.None,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 4.dp)) {
                        Surface(color = priorityColor.copy(alpha = 0.16f), shape = CircleShape) {
                            Text(priority.label, style = MaterialTheme.typography.labelSmall, color = priorityColor, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                        }
                        note.todoBucket?.let { b ->
                            Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = CircleShape) {
                                Text(b, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                            }
                        }
                        note.todoDueDate?.let { due ->
                            Surface(color = MaterialTheme.colorScheme.surfaceContainerHighest, shape = CircleShape) {
                                Text(DateHelpers.italianShortDate(due), style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                            }
                        }
                    }
                }
                Box {
                    IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Filled.MoreVert, contentDescription = "Azioni")
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        TodoStatus.entries.forEach { st ->
                            DropdownMenuItem(
                                text = { Text("Sposta in ${st.label}") },
                                onClick = { menuOpen = false; viewModel.patchNote(note.id) { it.copy(todoStatus = st) } },
                            )
                        }
                        DropdownMenuItem(
                            text = { Text("Sposta nel Cestino") },
                            onClick = { menuOpen = false; viewModel.moveNoteToTrash(note.id) },
                        )
                    }
                }
            }

            if (checklist.isNotEmpty()) {
                Column(modifier = Modifier.padding(start = 34.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    checklist.forEachIndexed { idx, entry ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Checkbox(
                                checked = entry.checked,
                                onCheckedChange = { checked ->
                                    val updated = checklist.toMutableList()
                                    updated[idx] = entry.copy(checked = checked)
                                    val newHtml = NoteHtmlCodec.checklistHtml(updated)
                                    viewModel.patchNote(note.id) { it.copy(contentHtml = newHtml) }
                                },
                                modifier = Modifier.size(22.dp),
                            )
                            Text(
                                entry.text,
                                style = MaterialTheme.typography.bodyMedium,
                                textDecoration = if (entry.checked) TextDecoration.LineThrough else TextDecoration.None,
                            )
                        }
                    }
                }
            }
        }
    }
}
