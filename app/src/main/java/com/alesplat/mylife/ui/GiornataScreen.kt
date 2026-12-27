package com.alesplat.mylife.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.models.*
import com.alesplat.mylife.services.NoteHtmlCodec
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneOffset

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GiornataScreen(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    var daysBefore by remember { mutableStateOf(14L) }
    var daysAfter by remember { mutableStateOf(14L) }
    var showDatePicker by remember { mutableStateOf(false) }

    val visibleDays = remember(state.selectedDateIso, state.granularity, state.hideDaysWithoutNotes, state.notes, state.calendarEvents, daysBefore, daysAfter) {
        val (start, end) = when (state.granularity) {
            Granularity.DAY -> state.selectedDateIso to state.selectedDateIso
            Granularity.WEEK -> DateHelpers.addingDays(-3, state.selectedDateIso) to DateHelpers.addingDays(3, state.selectedDateIso)
            Granularity.MONTH -> DateHelpers.addingDays(-daysBefore, state.selectedDateIso) to DateHelpers.addingDays(daysAfter, state.selectedDateIso)
        }
        val all = DateHelpers.daysRange(start, end)
        if (!state.hideDaysWithoutNotes) all else {
            val noteDays = state.giornataNotesInActiveEnv.map { it.dateIso }.toSet()
            val eventDays = state.visibleCalendarEvents.map { it.dateIso }.toSet()
            all.filter { it == state.selectedDateIso || it == DateHelpers.todayIso() || it in noteDays || it in eventDays }
        }
    }

    LaunchedEffect(Unit) {
        val idx = visibleDays.indexOf(state.selectedDateIso)
        if (idx >= 0) listState.scrollToItem(idx + 1)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Giornata", style = MaterialTheme.typography.headlineMedium) },
                actions = { EnvironmentAndSyncActions(viewModel) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        floatingActionButton = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                FilledTonalButton(
                    onClick = {
                        val today = DateHelpers.todayIso()
                        viewModel.selectDate(today)
                        val idx = visibleDays.indexOf(today)
                        if (idx >= 0) scope.launch { listState.animateScrollToItem(idx + 1) }
                    },
                    shape = CircleShape,
                ) {
                    Text("Oggi")
                }
                ExtendedFloatingActionButton(
                    onClick = { viewModel.createNote(sectionId = "giornata", dateIso = state.selectedDateIso) },
                    icon = { Icon(Icons.Filled.Edit, contentDescription = null) },
                    text = { Text("Nuova nota") },
                    shape = RoundedCornerShape(22.dp),
                    containerColor = MaterialTheme.colorScheme.primaryContainer,
                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }
        },
    ) { padding ->
        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = padding.calculateTopPadding() + 6.dp, bottom = 104.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Expressive control bar
            item(key = "controls") {
                ElevatedCard(
                    shape = RoundedCornerShape(24.dp),
                    colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        SingleChoiceSegmentedButtonRow(modifier = Modifier.weight(1f)) {
                            Granularity.entries.forEachIndexed { idx, g ->
                                SegmentedButton(
                                    selected = state.granularity == g,
                                    onClick = { viewModel.setGranularity(g) },
                                    shape = SegmentedButtonDefaults.itemShape(idx, Granularity.entries.size),
                                    label = { Text(g.label, maxLines = 1) },
                                )
                            }
                        }
                        FilledTonalIconButton(onClick = { showDatePicker = true }, shape = CircleShape) {
                            Icon(Icons.Outlined.CalendarMonth, contentDescription = "Scegli data")
                        }
                        FilledTonalIconToggleButton(
                            checked = state.hideDaysWithoutNotes,
                            onCheckedChange = { checked ->
                                viewModel.updateActiveEnvPreferences { it.copy(hideGiornataDaysWithoutNotes = checked) }
                            },
                            shape = CircleShape,
                        ) {
                            Icon(Icons.Outlined.FilterList, contentDescription = "Nascondi giorni vuoti")
                        }
                    }
                }
            }

            if (state.granularity == Granularity.MONTH) {
                item(key = "load-prev") {
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        FilledTonalButton(onClick = { daysBefore += 30 }, shape = CircleShape) {
                            Icon(Icons.Filled.KeyboardArrowUp, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Carica mese precedente")
                        }
                    }
                }
            }

            items(visibleDays, key = { it }) { dayIso ->
                DayBlock(dayIso = dayIso, viewModel = viewModel)
            }

            if (state.granularity == Granularity.MONTH) {
                item(key = "load-next") {
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        FilledTonalButton(onClick = { daysAfter += 30 }, shape = CircleShape) {
                            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("Carica mese successivo")
                        }
                    }
                }
            }
        }
    }

    if (showDatePicker) {
        val pickerState = rememberDatePickerState()
        DatePickerDialog(
            onDismissRequest = { showDatePicker = false },
            confirmButton = {
                TextButton(onClick = {
                    pickerState.selectedDateMillis?.let { ms ->
                        val iso = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()
                        viewModel.selectDate(iso)
                    }
                    showDatePicker = false
                }) { Text("Vai") }
            },
            dismissButton = { TextButton(onClick = { showDatePicker = false }) { Text("Annulla") } },
        ) {
            DatePicker(state = pickerState)
        }
    }
}

@Composable
private fun DayBlock(dayIso: String, viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    val isToday = dayIso == DateHelpers.todayIso()
    val dayNotes = state.giornataNotesInActiveEnv.filter { it.dateIso == dayIso }
    val dayEvents = state.visibleCalendarEvents.filter { it.dateIso == dayIso }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (isToday) {
                    Surface(
                        color = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary,
                        shape = CircleShape,
                    ) {
                        Text(
                            "OGGI",
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                        )
                    }
                }
                Text(
                    DateHelpers.italianLongDate(dayIso),
                    style = MaterialTheme.typography.titleMedium,
                    color = if (isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onBackground,
                )
            }
            FilledTonalIconButton(
                onClick = {
                    viewModel.selectDate(dayIso)
                    viewModel.createNote(sectionId = "giornata", dateIso = dayIso)
                },
                modifier = Modifier.size(34.dp),
                shape = CircleShape,
            ) {
                Icon(Icons.Filled.Add, contentDescription = "Aggiungi nota", modifier = Modifier.size(18.dp))
            }
        }

        dayEvents.forEach { ev ->
            CalendarEventCard(event = ev, viewModel = viewModel)
        }

        if (dayNotes.isEmpty() && dayEvents.isEmpty()) {
            OutlinedCard(
                onClick = {
                    viewModel.selectDate(dayIso)
                    viewModel.createNote(sectionId = "giornata", dateIso = dayIso)
                },
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.outlinedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLowest),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Icon(Icons.Outlined.AddCircleOutline, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("Aggiungi appunto per questo giorno…", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        } else {
            dayNotes.forEach { note ->
                GiornataNoteCard(note = note, viewModel = viewModel)
            }
        }
    }
}

@Composable
private fun CalendarEventCard(event: CalendarEvent, viewModel: AppViewModel) {
    val context = LocalContext.current
    var showPeople by remember { mutableStateOf(false) }
    var showMenu by remember { mutableStateOf(false) }
    var showRename by remember { mutableStateOf(false) }
    var renameDraft by remember(event.title) { mutableStateOf(event.title) }

    val accent = remember(event.calendarColor, event.provider) {
        event.calendarColor?.let { hex ->
            runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull()
        } ?: if (event.provider == CalendarProvider.TEAMS) Color(0xFF5865B5) else Color(0xFF3E6A58)
    }

    Card(
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                modifier = Modifier
                    .width(4.dp)
                    .height(58.dp)
                    .clip(CircleShape)
                    .background(accent)
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                    Text(
                        "${event.startTime}${if (event.endTime.isNotBlank()) " – ${event.endTime}" else ""}" +
                            (event.calendarName?.let { " • $it" } ?: ""),
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Box {
                        IconButton(onClick = { showMenu = true }, modifier = Modifier.size(26.dp)) {
                            Icon(Icons.Filled.MoreVert, contentDescription = "Opzioni evento", modifier = Modifier.size(18.dp))
                        }
                        DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                            DropdownMenuItem(text = { Text("Apri / Crea nota") }, onClick = { showMenu = false; viewModel.openOrCreateNoteForEvent(event) })
                            DropdownMenuItem(text = { Text("Rinomina evento") }, onClick = { showMenu = false; showRename = true })
                            DropdownMenuItem(text = { Text("Nascondi evento") }, onClick = { showMenu = false; viewModel.hideCalendarEvent(event.id) })
                        }
                    }
                }
                Text(event.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (event.organizer != null || event.attendees.isNotEmpty()) {
                        AssistChip(
                            onClick = { showPeople = true },
                            label = { Text("${event.attendees.size + if (event.organizer != null) 1 else 0} persone") },
                            leadingIcon = { Icon(Icons.Outlined.People, contentDescription = null, modifier = Modifier.size(15.dp)) },
                            shape = CircleShape,
                        )
                    }
                    if (!event.joinUrl.isNullOrBlank()) {
                        FilledTonalButton(
                            onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(event.joinUrl))) },
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                            shape = CircleShape,
                        ) {
                            Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Partecipa", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    FilledTonalButton(
                        onClick = { viewModel.openOrCreateNoteForEvent(event) },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        shape = CircleShape,
                    ) {
                        Text("Appunti", style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
        }
    }

    if (showPeople) {
        AlertDialog(
            onDismissRequest = { showPeople = false },
            title = { Text("Partecipanti") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    event.organizer?.let { Text("Organizzatore: $it", fontWeight = FontWeight.SemiBold) }
                    if (event.attendees.isNotEmpty()) {
                        Text("Invitati:", fontWeight = FontWeight.SemiBold)
                        event.attendees.forEach { Text("• $it", style = MaterialTheme.typography.bodySmall) }
                    }
                    event.optionalAttendees?.takeIf { it.isNotEmpty() }?.let { opt ->
                        Text("Opzionali:", fontWeight = FontWeight.SemiBold)
                        opt.forEach { Text("• $it", style = MaterialTheme.typography.bodySmall) }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { showPeople = false }) { Text("Chiudi") } },
        )
    }

    if (showRename) {
        AlertDialog(
            onDismissRequest = { showRename = false },
            title = { Text("Rinomina evento") },
            text = { OutlinedTextField(value = renameDraft, onValueChange = { renameDraft = it }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = {
                    if (renameDraft.isNotBlank()) viewModel.renameCalendarEvent(event.id, renameDraft.trim())
                    showRename = false
                }) { Text("Salva") }
            },
            dismissButton = { TextButton(onClick = { showRename = false }) { Text("Annulla") } },
        )
    }
}

@Composable
private fun GiornataNoteCard(note: NoteItem, viewModel: AppViewModel) {
    val preview = remember(note.contentHtml) { NoteHtmlCodec.plainText(note.contentHtml) }
    val checklist = remember(note.contentHtml) { NoteHtmlCodec.parseChecklist(note.contentHtml) }
    var menuOpen by remember { mutableStateOf(false) }

    ElevatedCard(
        onClick = { viewModel.openNote(note.id) },
        shape = RoundedCornerShape(24.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.weight(1f)) {
                    if (note.todoStatus != null || note.createdInTodo == true) {
                        Icon(
                            if (note.todoStatus == TodoStatus.DONE) Icons.Filled.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(18.dp),
                        )
                    } else if (note.linkedEvent != null) {
                        Icon(Icons.Outlined.EventNote, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                    }
                    Text(note.displayTitle, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(DateHelpers.formattedTime(note.updatedAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Box {
                        IconButton(onClick = { menuOpen = true }, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Filled.MoreVert, contentDescription = "Azioni", modifier = Modifier.size(18.dp))
                        }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            if (note.todoStatus == null) {
                                DropdownMenuItem(
                                    text = { Text("Aggiungi a To-Do") },
                                    onClick = {
                                        menuOpen = false
                                        viewModel.patchNote(note.id) { it.copy(todoStatus = TodoStatus.TODO) }
                                        viewModel.showToast("Aggiunta a To-Do")
                                    },
                                )
                            }
                            DropdownMenuItem(
                                text = { Text("Sposta nel Cestino") },
                                onClick = { menuOpen = false; viewModel.moveNoteToTrash(note.id) },
                            )
                        }
                    }
                }
            }

            if (checklist.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    checklist.take(4).forEach { item ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(
                                if (item.checked) Icons.Filled.CheckBox else Icons.Outlined.CheckBoxOutlineBlank,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                                tint = if (item.checked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Text(
                                item.text,
                                style = MaterialTheme.typography.bodyMedium,
                                textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            } else if (preview.isNotBlank()) {
                Text(preview, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 5, overflow = TextOverflow.Ellipsis)
            }

            if (!note.syncGroupId.isNullOrBlank()) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(Icons.Filled.Link, contentDescription = null, modifier = Modifier.size(14.dp), tint = MaterialTheme.colorScheme.primary)
                    Text("Nota sincronizzata", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
            }
        }
    }
}
