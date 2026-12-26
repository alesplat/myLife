import Foundation
import UIKit

/// Structured special blocks embedded inside myLife HTML notes (tables, checklists, date boxes, images).
public struct NoteTableBlock: Identifiable, Equatable, Sendable {
    public var id: String = UUID().uuidString
    public var rows: [[String]]

    public init(rows: [[String]] = [["Intestazione 1", "Intestazione 2"], ["", ""]]) {
        self.rows = rows
    }
}

public struct NoteDateBoxBlock: Identifiable, Equatable, Sendable {
    public var id: String = UUID().uuidString
    public var dateIso: String
    public var title: String
    public var bodyText: String

    public init(dateIso: String = DateHelpers.todayIso(), title: String = "", bodyText: String = "") {
        self.dateIso = dateIso
        self.title = title
        self.bodyText = bodyText
    }
}

public struct TodoChecklistEntry: Identifiable, Equatable, Sendable {
    public var id: String = UUID().uuidString
    public var text: String
    public var checked: Bool

    public init(text: String, checked: Bool = false) {
        self.text = text
        self.checked = checked
    }
}

/// Converts between myLife web/Drive HTML and native UIKit NSAttributedString, plain text, Markdown, and checklists.
public enum NoteHTMLCodec {
    public static func plainText(from html: String) -> String {
        guard !html.isEmpty else { return "" }
        let withNewlines = html
            .replacingOccurrences(of: "<br\\s*/?>", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "</(p|div|li|h[1-6]|tr|blockquote)>", with: "\n", options: .regularExpression)
            .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
        return withNewlines.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func attributedString(from html: String, baseFontSize: CGFloat = 16, textColor: UIColor = .label) -> NSAttributedString {
        let trimmed = html.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty || trimmed == "<p></p>" {
            return NSAttributedString(string: "", attributes: [
                .font: UIFont.systemFont(ofSize: baseFontSize),
                .foregroundColor: textColor
            ])
        }

        let styledHTML = """
        <!doctype html>
        <html>
        <head>
        <meta charset="utf-8">
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, sans-serif;
            font-size: \(baseFontSize)px;
            line-height: 1.55;
            margin: 0;
            padding: 0;
          }
          h1 { font-size: \(baseFontSize * 1.45)px; font-weight: 700; }
          h2 { font-size: \(baseFontSize * 1.25)px; font-weight: 700; }
          h3 { font-size: \(baseFontSize * 1.1)px; font-weight: 600; }
          p { margin: 0 0 8px 0; }
          ul, ol { margin: 4px 0 8px 0; padding-left: 20px; }
          blockquote { border-left: 3px solid #888; padding-left: 10px; color: #666; }
          pre, code { font-family: ui-monospace, Menlo, monospace; font-size: \(baseFontSize * 0.9)px; }
        </style>
        </head>
        <body>\(html)</body>
        </html>
        """

        if let data = styledHTML.data(using: .utf8),
           let parsed = try? NSMutableAttributedString(
               data: data,
               options: [
                   .documentType: NSAttributedString.DocumentType.html,
                   .characterEncoding: String.Encoding.utf8.rawValue
               ],
               documentAttributes: nil
           ) {
            let fullRange = NSRange(location: 0, length: parsed.length)
            // Adapt default black HTML text color to dynamic UIColor.label for Dark Mode
            parsed.enumerateAttribute(.foregroundColor, in: fullRange, options: []) { value, range, _ in
                if let color = value as? UIColor {
                    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
                    if color.getRed(&r, green: &g, blue: &b, alpha: &a), r < 0.05 && g < 0.05 && b < 0.05 {
                        parsed.addAttribute(.foregroundColor, value: textColor, range: range)
                    }
                } else {
                    parsed.addAttribute(.foregroundColor, value: textColor, range: range)
                }
            }
            // Trim trailing newline added by NSAttributedString HTML importer
            while parsed.length > 0 && parsed.string.hasSuffix("\n") {
                parsed.deleteCharacters(in: NSRange(location: parsed.length - 1, length: 1))
            }
            return parsed
        }

        return NSAttributedString(string: plainText(from: html), attributes: [
            .font: UIFont.systemFont(ofSize: baseFontSize),
            .foregroundColor: textColor
        ])
    }

    public static func html(from attributed: NSAttributedString) -> String {
        if attributed.length == 0 { return "<p></p>" }
        let fullRange = NSRange(location: 0, length: attributed.length)
        var paragraphsHtml: [String] = []

        let fullString = attributed.string as NSString
        var cursor = 0
        while cursor <= fullString.length {
            let lineRange = fullString.lineRange(for: NSRange(location: cursor, length: 0))
            var contentRange = lineRange
            while contentRange.length > 0 {
                let lastChar = fullString.character(at: contentRange.location + contentRange.length - 1)
                if lastChar == 10 || lastChar == 13 {
                    contentRange.length -= 1
                } else {
                    break
                }
            }

            if contentRange.length == 0 {
                paragraphsHtml.append("<p></p>")
            } else {
                var inner = ""
                var headingTag: String?
                attributed.enumerateAttributes(in: contentRange, options: []) { attrs, runRange, _ in
                    let rawText = fullString.substring(with: runRange)
                    var piece = escapeHTML(rawText)

                    if let font = attrs[.font] as? UIFont {
                        let traits = font.fontDescriptor.symbolicTraits
                        if font.pointSize >= 21 && headingTag == nil { headingTag = "h1" }
                        else if font.pointSize >= 18.5 && headingTag == nil { headingTag = "h2" }

                        if traits.contains(.traitBold) && headingTag == nil {
                            piece = "<strong>\(piece)</strong>"
                        }
                        if traits.contains(.traitItalic) {
                            piece = "<em>\(piece)</em>"
                        }
                    }
                    if let underline = attrs[.underlineStyle] as? Int, underline != 0 {
                        piece = "<u>\(piece)</u>"
                    }
                    if let strike = attrs[.strikethroughStyle] as? Int, strike != 0 {
                        piece = "<s>\(piece)</s>"
                    }
                    if let bg = attrs[.backgroundColor] as? UIColor, let hex = bg.toHexStringIfNonClear() {
                        piece = "<mark style=\"background-color: \(hex)\">\(piece)</mark>"
                    }
                    if let fg = attrs[.foregroundColor] as? UIColor, !fg.isDefaultLabelLike, let hex = fg.toHexStringIfNonClear() {
                        piece = "<span style=\"color: \(hex)\">\(piece)</span>"
                    }
                    if let link = attrs[.link] {
                        let href = (link as? URL)?.absoluteString ?? String(describing: link)
                        piece = "<a href=\"\(escapeHTML(href))\">\(piece)</a>"
                    }
                    inner += piece
                }
                let tag = headingTag ?? "p"
                paragraphsHtml.append("<\(tag)>\(inner)</\(tag)>")
            }

            let next = lineRange.location + lineRange.length
            if next <= cursor || next >= fullString.length { break }
            cursor = next
        }

        return paragraphsHtml.isEmpty ? "<p></p>" : paragraphsHtml.joined()
    }

    public static func appendTableHTML(_ table: NoteTableBlock, to html: String) -> String {
        var rowsHtml = ""
        for (rIdx, row) in table.rows.enumerated() {
            let tag = rIdx == 0 ? "th" : "td"
            let cells = row.map { "<\(tag)><p>\(escapeHTML($0))</p></\(tag)>" }.joined()
            rowsHtml += "<tr>\(cells)</tr>"
        }
        return html + "<table><tbody>\(rowsHtml)</tbody></table><p></p>"
    }

    public static func appendDateBoxHTML(_ box: NoteDateBoxBlock, to html: String) -> String {
        let titleHtml = box.title.isEmpty ? "" : "<p><strong>\(escapeHTML(box.title))</strong></p>"
        let bodyHtml = box.bodyText
            .components(separatedBy: .newlines)
            .map { "<p>\(escapeHTML($0))</p>" }
            .joined()
        return html + "<div data-type=\"date-section\" data-date-iso=\"\(box.dateIso)\">\(titleHtml)\(bodyHtml)</div><p></p>"
    }

    // MARK: - To-Do Checklist Parsing & Serialization (compatible with todoChecklist.ts)

    public static func parseChecklist(from html: String) -> [TodoChecklistEntry] {
        var entries: [TodoChecklistEntry] = []
        let pattern = #"<li[^>]*data-type="taskItem"[^>]*data-checked="(true|false)"[^>]*>(.*?)</li>"#
        if let regex = try? NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators, .caseInsensitive]) {
            let ns = html as NSString
            let matches = regex.matches(in: html, range: NSRange(location: 0, length: ns.length))
            for m in matches {
                let checked = ns.substring(with: m.range(at: 1)).lowercased() == "true"
                let text = plainText(from: ns.substring(with: m.range(at: 2)))
                if !text.isEmpty {
                    entries.append(TodoChecklistEntry(text: text, checked: checked))
                }
            }
        }
        return entries
    }

    public static func checklistHTML(from entries: [TodoChecklistEntry]) -> String {
        guard !entries.isEmpty else { return "<p></p>" }
        let items = entries.map { entry in
            "<li data-type=\"taskItem\" data-checked=\"\(entry.checked ? "true" : "false")\"><p>\(escapeHTML(entry.text))</p></li>"
        }.joined()
        return "<ul data-type=\"taskList\">\(items)</ul>"
    }

    public static func markdownExport(for note: NoteItem) -> String {
        "# \(note.displayTitle)\n\n_\(DateHelpers.italianLongDate(fromIso: note.dateIso))_\n\n\(plainText(from: note.contentHtml))"
    }

    public static func escapeHTML(_ text: String) -> String {
        text
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }
}

private extension UIColor {
    var isDefaultLabelLike: Bool {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getRed(&r, green: &g, blue: &b, alpha: &a) else { return true }
        let isNearBlack = r < 0.08 && g < 0.08 && b < 0.08
        let isNearWhite = r > 0.92 && g > 0.92 && b > 0.92
        return isNearBlack || isNearWhite
    }

    func toHexStringIfNonClear() -> String? {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getRed(&r, green: &g, blue: &b, alpha: &a), a > 0.05 else { return nil }
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
    }
}
