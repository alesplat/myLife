package com.alesplat.mylife.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.alesplat.mylife.models.SectionColorKey

/**
 * Pure Material 3 Expressive theme using MaterialExpressiveTheme + MotionScheme.expressive()
 * with dynamic surface container tinting from the active myLife palette.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun MyLifeExpressiveTheme(
    colorKey: SectionColorKey,
    darkTheme: Boolean,
    content: @Composable () -> Unit,
) {
    val pal = ThemePalette.palette(colorKey)
    val colorScheme = buildExpressiveColorScheme(pal, darkTheme)

    val expressiveShapes = Shapes(
        extraSmall = RoundedCornerShape(10.dp),
        small = RoundedCornerShape(14.dp),
        medium = RoundedCornerShape(20.dp),
        large = RoundedCornerShape(28.dp),
        extraLarge = RoundedCornerShape(34.dp),
    )

    val expressiveTypography = Typography(
        displaySmall = TextStyle(fontSize = 34.sp, lineHeight = 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp),
        headlineLarge = TextStyle(fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.3).sp),
        headlineMedium = TextStyle(fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold),
        headlineSmall = TextStyle(fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight.SemiBold),
        titleLarge = TextStyle(fontSize = 19.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold),
        titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold),
        titleSmall = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold),
        bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.Normal),
        bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Normal),
        labelLarge = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold),
        labelMedium = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold),
        labelSmall = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold),
    )

    MaterialExpressiveTheme(
        colorScheme = colorScheme,
        motionScheme = MotionScheme.expressive(),
        shapes = expressiveShapes,
        typography = expressiveTypography,
        content = content,
    )
}

private fun buildExpressiveColorScheme(pal: SectionPalette, dark: Boolean): ColorScheme {
    val hue = pal.dot
    return if (dark) {
        darkColorScheme(
            primary = pal.darkPrimary,
            onPrimary = pal.lightOnContainer,
            primaryContainer = pal.darkContainer,
            onPrimaryContainer = pal.darkOnContainer,
            secondary = ThemePalette.mixSurface(pal.darkPrimary, Color(0xFFB8C4D0), 0.35f),
            onSecondary = Color(0xFF141C22),
            secondaryContainer = pal.darkSubtle,
            onSecondaryContainer = pal.darkOnContainer,
            tertiary = Color(0xFFE5B09B),
            onTertiary = Color(0xFF3D1E13),
            background = ThemePalette.mixSurface(Color(0xFF101215), hue, 0.10f),
            onBackground = Color(0xFFE8ECEF),
            surface = ThemePalette.mixSurface(Color(0xFF121417), hue, 0.12f),
            onSurface = Color(0xFFE8ECEF),
            surfaceVariant = ThemePalette.mixSurface(Color(0xFF1F242B), hue, 0.22f),
            onSurfaceVariant = Color(0xFFB6C0C8),
            surfaceContainerLowest = ThemePalette.mixSurface(Color(0xFF0C0E11), hue, 0.08f),
            surfaceContainerLow = ThemePalette.mixSurface(Color(0xFF171B20), hue, 0.14f),
            surfaceContainer = ThemePalette.mixSurface(Color(0xFF1B2026), hue, 0.20f),
            surfaceContainerHigh = ThemePalette.mixSurface(Color(0xFF222830), hue, 0.27f),
            surfaceContainerHighest = ThemePalette.mixSurface(Color(0xFF2A313B), hue, 0.32f),
            outline = ThemePalette.mixSurface(Color(0xFF3B434D), hue, 0.28f),
            outlineVariant = ThemePalette.mixSurface(Color(0xFF262D35), hue, 0.22f),
        )
    } else {
        lightColorScheme(
            primary = pal.lightPrimary,
            onPrimary = Color.White,
            primaryContainer = pal.lightContainer,
            onPrimaryContainer = pal.lightOnContainer,
            secondary = ThemePalette.mixSurface(pal.lightPrimary, Color(0xFF4B5A66), 0.35f),
            onSecondary = Color.White,
            secondaryContainer = pal.lightSubtle,
            onSecondaryContainer = pal.lightOnContainer,
            tertiary = Color(0xFF94563E),
            onTertiary = Color.White,
            background = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.09f),
            onBackground = Color(0xFF171C20),
            surface = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.10f),
            onSurface = Color(0xFF171C20),
            surfaceVariant = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.18f),
            onSurfaceVariant = Color(0xFF4B555E),
            surfaceContainerLowest = Color.White,
            surfaceContainerLow = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.05f),
            surfaceContainer = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.13f),
            surfaceContainerHigh = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.20f),
            surfaceContainerHighest = ThemePalette.mixSurface(Color(0xFFFFFFFF), hue, 0.26f),
            outline = ThemePalette.mixSurface(Color(0xFF8B949E), hue, 0.30f),
            outlineVariant = ThemePalette.mixSurface(Color(0xFFD0D7DE), hue, 0.24f),
        )
    }
}
