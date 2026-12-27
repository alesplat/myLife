package com.alesplat.mylife.services

import com.alesplat.mylife.models.DateHelpers
import com.alesplat.mylife.models.NoteItem
import com.alesplat.mylife.models.TodoChecklistEntry

object NoteHtmlCodec {

    fun plainText(html: String): String {
        if (html.isBlank()) return ""
        return html
            .replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("</(p|div|li|h[1-6]|tr|blockquote)>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), "")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .trim()
    }

    fun htmlFromPlainText(text: String): String {
        if (text.isBlank()) return "<p></p>"
        return text.lines().joinToString("") { line ->
            val trimmed = line.trim()
            when {
                trimmed.startsWith("# ") -> "<h1>${escapeHtml(trimmed.removePrefix("# "))}</h1>"
                trimmed.startsWith("## ") -> "<h2>${escapeHtml(trimmed.removePrefix("## "))}</h2>"
                trimmed.startsWith("☐ ") -> "<ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p>${escapeHtml(trimmed.removePrefix("☐ "))}</p></li></ul>"
                trimmed.startsWith("☑ ") -> "<ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"true\"><p>${escapeHtml(trimmed.removePrefix("☑ "))}</p></li></ul>"
                else -> "<p>${escapeHtml(line)}</p>"
            }
        }
    }

    fun parseChecklist(html: String): List<TodoChecklistEntry> {
        val regex = Regex("""<li[^>]*data-type="taskItem"[^>]*data-checked="(true|false)"[^>]*>(.*?)</li>""", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
        return regex.findAll(html).mapNotNull { m ->
            val checked = m.groupValues[1].equals("true", ignoreCase = true)
            val txt = plainText(m.groupValues[2])
            if (txt.isBlank()) null else TodoChecklistEntry(text = txt, checked = checked)
        }.toList()
    }

    fun checklistHtml(entries: List<TodoChecklistEntry>): String {
        if (entries.isEmpty()) return "<p></p>"
        val items = entries.joinToString("") { e ->
            "<li data-type=\"taskItem\" data-checked=\"${if (e.checked) "true" else "false"}\"><p>${escapeHtml(e.text)}</p></li>"
        }
        return "<ul data-type=\"taskList\">$items</ul>"
    }

    fun appendTableHtml(rows: List<List<String>>, html: String): String {
        val rowsHtml = rows.mapIndexed { rIdx, row ->
            val tag = if (rIdx == 0) "th" else "td"
            "<tr>" + row.joinToString("") { "<$tag><p>${escapeHtml(it)}</p></$tag>" } + "</tr>"
        }.joinToString("")
        return "$html<table><tbody>$rowsHtml</tbody></table><p></p>"
    }

    fun appendDateBoxHtml(dateIso: String, title: String, bodyText: String, html: String): String {
        val tHtml = if (title.isBlank()) "" else "<p><strong>${escapeHtml(title)}</strong></p>"
        val bHtml = bodyText.lines().joinToString("") { "<p>${escapeHtml(it)}</p>" }
        return "$html<div data-type=\"date-section\" data-date-iso=\"$dateIso\">$tHtml$bHtml</div><p></p>"
    }

    fun markdownExport(note: NoteItem): String =
        "# ${note.displayTitle}\n\n_${DateHelpers.italianLongDate(note.dateIso)}_\n\n${plainText(note.contentHtml)}"

    fun escapeHtml(text: String): String = text
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")
}
