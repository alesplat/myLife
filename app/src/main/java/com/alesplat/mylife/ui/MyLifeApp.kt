package com.alesplat.mylife.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.alesplat.mylife.AppTab
import com.alesplat.mylife.AppViewModel
import com.alesplat.mylife.SyncState
import com.alesplat.mylife.theme.ThemePalette

@Composable
fun MyLifeApp(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    val snackbarHostState = remember { SnackbarHostState() }

    LaunchedEffect(state.toastMessage) {
        val msg = state.toastMessage
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg, duration = SnackbarDuration.Short)
            viewModel.clearToast()
        }
    }

    if (state.openNoteId != null) {
        NoteEditorScreen(
            noteId = state.openNoteId!!,
            viewModel = viewModel,
            onBack = { viewModel.openNote(null) },
        )
        return
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbarHostState) },
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            NavigationBar(
                containerColor = MaterialTheme.colorScheme.surfaceContainer,
                tonalElevation = 0.dp,
            ) {
                AppTab.entries.forEach { tab ->
                    val selected = state.selectedTab == tab
                    val icon = when (tab) {
                        AppTab.GIORNATA -> if (selected) Icons.Filled.Today else Icons.Outlined.Today
                        AppTab.NOTES -> if (selected) Icons.Filled.Folder else Icons.Outlined.Folder
                        AppTab.TODO -> if (selected) Icons.Filled.Checklist else Icons.Outlined.Checklist
                        AppTab.SEARCH -> if (selected) Icons.Filled.Search else Icons.Outlined.Search
                        AppTab.SETTINGS -> if (selected) Icons.Filled.Settings else Icons.Outlined.Settings
                    }
                    NavigationBarItem(
                        selected = selected,
                        onClick = { viewModel.selectTab(tab) },
                        icon = { Icon(icon, contentDescription = tab.label) },
                        label = { Text(tab.label, maxLines = 1) },
                    )
                }
            }
        },
    ) { innerPadding ->
        AnimatedContent(
            targetState = state.selectedTab,
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            label = "tab-transition",
        ) { tab ->
            when (tab) {
                AppTab.GIORNATA -> GiornataScreen(viewModel)
                AppTab.NOTES -> SectionsAndNotesScreen(viewModel)
                AppTab.TODO -> TodoBoardScreen(viewModel)
                AppTab.SEARCH -> SearchScreen(viewModel)
                AppTab.SETTINGS -> SettingsScreen(viewModel)
            }
        }
    }
}

@Composable
fun EnvironmentAndSyncActions(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsState()
    var envMenuOpen by remember { mutableStateOf(false) }
    val pal = ThemePalette.palette(state.activeColorKey)

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box {
            AssistChip(
                onClick = { envMenuOpen = true },
                label = { Text(state.activeEnvironment.name) },
                leadingIcon = {
                    Box(
                        modifier = Modifier
                            .size(9.dp)
                            .clip(CircleShape)
                            .background(pal.dot)
                    )
                },
                trailingIcon = { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, modifier = Modifier.size(16.dp)) },
                shape = CircleShape,
            )
            DropdownMenu(expanded = envMenuOpen, onDismissRequest = { envMenuOpen = false }) {
                state.settings.environments.forEach { env ->
                    DropdownMenuItem(
                        text = { Text(env.name) },
                        leadingIcon = {
                            if (env.id == state.activeEnvironmentId) {
                                Icon(Icons.Filled.Check, contentDescription = null)
                            }
                        },
                        onClick = {
                            envMenuOpen = false
                            viewModel.switchEnvironment(env.id)
                        },
                    )
                }
            }
        }

        FilledTonalIconButton(
            onClick = {
                viewModel.syncNow(silent = false)
                viewModel.refreshCalendars()
            },
            shape = CircleShape,
        ) {
            when (state.syncState) {
                is SyncState.Syncing -> CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                is SyncState.Synced -> Icon(Icons.Filled.CloudDone, contentDescription = "Sincronizzato")
                is SyncState.Error -> Icon(Icons.Filled.CloudOff, contentDescription = "Errore sync", tint = MaterialTheme.colorScheme.error)
                SyncState.Idle -> Icon(
                    if (state.authStatus.google.connected) Icons.Outlined.Cloud else Icons.Outlined.CloudOff,
                    contentDescription = "Sincronizza",
                )
            }
        }
    }
}
