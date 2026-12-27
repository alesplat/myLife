package com.alesplat.mylife

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.alesplat.mylife.theme.MyLifeExpressiveTheme
import com.alesplat.mylife.ui.MyLifeApp

class MainActivity : ComponentActivity() {
    private val viewModel: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIntent(intent)

        setContent {
            val state by viewModel.state.collectAsState()
            MyLifeExpressiveTheme(
                colorKey = state.activeColorKey,
                darkTheme = state.isDarkTheme,
            ) {
                MyLifeApp(viewModel = viewModel)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        if (viewModel.state.value.authStatus.google.connected) {
            viewModel.syncNow(silent = true)
            viewModel.refreshCalendars()
        }
    }

    private fun handleIntent(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "mylife" || uri.scheme?.startsWith("com.googleusercontent.apps.") == true) {
            viewModel.handleOAuthRedirect(uri)
        }
    }
}
