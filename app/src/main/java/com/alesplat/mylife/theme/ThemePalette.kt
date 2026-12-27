package com.alesplat.mylife.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import com.alesplat.mylife.models.SectionColorKey

data class SectionPalette(
    val key: SectionColorKey,
    val label: String,
    val dot: Color,
    val lightPrimary: Color,
    val lightContainer: Color,
    val lightOnContainer: Color,
    val lightSubtle: Color,
    val darkPrimary: Color,
    val darkContainer: Color,
    val darkOnContainer: Color,
    val darkSubtle: Color,
) {
    fun primary(dark: Boolean): Color = if (dark) darkPrimary else lightPrimary
    fun container(dark: Boolean): Color = if (dark) darkContainer else lightContainer
    fun onContainer(dark: Boolean): Color = if (dark) darkOnContainer else lightOnContainer
    fun subtle(dark: Boolean): Color = if (dark) darkSubtle else lightSubtle
}

object ThemePalette {
    val all: Map<SectionColorKey, SectionPalette> = mapOf(
        SectionColorKey.SAGE to SectionPalette(
            SectionColorKey.SAGE, "Salvia", Color(0xFF5A8570),
            Color(0xFF3E6A58), Color(0xFFD3E6D8), Color(0xFF153326), Color(0xFFEAF3EC),
            Color(0xFF98C7B1), Color(0xFF264236), Color(0xFFD6EFE2), Color(0xFF1E2D26)
        ),
        SectionColorKey.BLUE to SectionPalette(
            SectionColorKey.BLUE, "Blu polvere", Color(0xFF5B7C9D),
            Color(0xFF416487), Color(0xFFD4E3F3), Color(0xFF142A40), Color(0xFFEAF1F9),
            Color(0xFF9EC2E6), Color(0xFF26394D), Color(0xFFD8E9FA), Color(0xFF1E2935)
        ),
        SectionColorKey.TERRACOTTA to SectionPalette(
            SectionColorKey.TERRACOTTA, "Terracotta", Color(0xFFB5745A),
            Color(0xFF94563E), Color(0xFFF2DDD3), Color(0xFF3D1E13), Color(0xFFFAF0EB),
            Color(0xFFE5B09B), Color(0xFF4B2D22), Color(0xFFF9E4DB), Color(0xFF32221C)
        ),
        SectionColorKey.LAVENDER to SectionPalette(
            SectionColorKey.LAVENDER, "Lavanda", Color(0xFF8474A8),
            Color(0xFF66578B), Color(0xFFE5DEF5), Color(0xFF261C3E), Color(0xFFF3F0FA),
            Color(0xFFC5B8E8), Color(0xFF372E4E), Color(0xFFECE6FA), Color(0xFF262134)
        ),
        SectionColorKey.OCHRE to SectionPalette(
            SectionColorKey.OCHRE, "Ocra", Color(0xFFA88A48),
            Color(0xFF876B2E), Color(0xFFF1E6C8), Color(0xFF36280B), Color(0xFFFAF5E7),
            Color(0xFFDFC78B), Color(0xFF46391C), Color(0xFFF7EED7), Color(0xFF2E2819)
        ),
        SectionColorKey.ROSE to SectionPalette(
            SectionColorKey.ROSE, "Rosa antico", Color(0xFFA86D7C),
            Color(0xFF8C5060), Color(0xFFF2DCE2), Color(0xFF3B1822), Color(0xFFFAF0F2),
            Color(0xFFE2AEBC), Color(0xFF4A2932), Color(0xFFF9E4E9), Color(0xFF312025)
        ),
        SectionColorKey.TEAL to SectionPalette(
            SectionColorKey.TEAL, "Ottanio", Color(0xFF3D8B8E),
            Color(0xFF2B6E70), Color(0xFFCBE8E8), Color(0xFF0F3233), Color(0xFFE6F4F4),
            Color(0xFF8ACBCE), Color(0xFF1F4244), Color(0xFFD2F2F2), Color(0xFF1A2E2F)
        ),
        SectionColorKey.CORAL to SectionPalette(
            SectionColorKey.CORAL, "Corallo", Color(0xFFD46A5E),
            Color(0xFFB24D42), Color(0xFFFADBD7), Color(0xFF461813), Color(0xFFFDF0EE),
            Color(0xFFF2A49B), Color(0xFF522722), Color(0xFFFDE4E1), Color(0xFF36201D)
        ),
        SectionColorKey.AMBER to SectionPalette(
            SectionColorKey.AMBER, "Ambra", Color(0xFFC97B36),
            Color(0xFFA35D1E), Color(0xFFF8E2CC), Color(0xFF3E2006), Color(0xFFFCF3EA),
            Color(0xFFEDB682), Color(0xFF4F3116), Color(0xFFFBE8D6), Color(0xFF332417)
        ),
        SectionColorKey.INDIGO to SectionPalette(
            SectionColorKey.INDIGO, "Indaco", Color(0xFF5865B5),
            Color(0xFF404D99), Color(0xFFDCE0F8), Color(0xFF171E47), Color(0xFFEEF0FC),
            Color(0xFFA6B0EC), Color(0xFF293059), Color(0xFFE2E6FC), Color(0xFF20243C)
        ),
        SectionColorKey.EMERALD to SectionPalette(
            SectionColorKey.EMERALD, "Smeraldo", Color(0xFF3F9668),
            Color(0xFF29754E), Color(0xFFCDECD9), Color(0xFF0E3320), Color(0xFFE8F7EE),
            Color(0xFF89D4AA), Color(0xFF1E4630), Color(0xFFD4F5E2), Color(0xFF192F23)
        ),
        SectionColorKey.PLUM to SectionPalette(
            SectionColorKey.PLUM, "Prugna", Color(0xFF9E5C8B),
            Color(0xFF7E406C), Color(0xFFF0D9E9), Color(0xFF38142E), Color(0xFFF9EEF6),
            Color(0xFFDBA2CA), Color(0xFF4A253F), Color(0xFFF7E3F1), Color(0xFF311E2B)
        ),
        SectionColorKey.SLATE to SectionPalette(
            SectionColorKey.SLATE, "Ardesia", Color(0xFF667582),
            Color(0xFF4B5A66), Color(0xFFDCE3E8), Color(0xFF1C252C), Color(0xFFEEF2F5),
            Color(0xFFA9B8C4), Color(0xFF2E373F), Color(0xFFE3EAF0), Color(0xFF22282D)
        ),
        SectionColorKey.SKY to SectionPalette(
            SectionColorKey.SKY, "Cielo", Color(0xFF438CC2),
            Color(0xFF2B6EA0), Color(0xFFCFE6F7), Color(0xFF0F2D45), Color(0xFFE9F4FC),
            Color(0xFF8EC5EE), Color(0xFF1F3E57), Color(0xFFD8EEFC), Color(0xFF1A2B3A)
        ),
    )

    fun palette(key: SectionColorKey): SectionPalette = all[key] ?: all.getValue(SectionColorKey.SAGE)

    fun mixSurface(base: Color, hue: Color, weight: Float): Color = lerp(base, hue, weight.coerceIn(0f, 1f))
}
