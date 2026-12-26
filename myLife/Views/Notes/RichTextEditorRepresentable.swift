import SwiftUI
import UIKit

public enum RichTextCommand: Equatable {
    case toggleBold
    case toggleItalic
    case toggleUnderline
    case toggleStrikethrough
    case setHeading(Int) // 0 = body, 1 = H1, 2 = H2
    case setTextColor(UIColor)
    case setHighlight(UIColor?)
    case insertBullet
    case insertChecklist
    case setAlignment(NSTextAlignment)
    case insertPlainText(String)
    case insertImage(UIImage)
    case undo
    case redo
    case scrollToTop
    case scrollToBottom
}

/// Pure native UIKit UITextView bridge:
/// - 100% native iOS 26 keyboard, autocapitalization, word selection, and hold-Backspace word acceleration
/// - Always opens scrolled to the very top (contentOffset = .zero)
/// - Supports live formatting commands and HTML serialization
struct RichTextEditorRepresentable: UIViewRepresentable {
    let noteId: String
    @Binding var html: String
    var baseFontSize: CGFloat
    var pendingCommand: RichTextCommand?
    var onCommandConsumed: () -> Void
    var onSelectionChange: (String) -> Void
    var onScrollDirectionChange: (String?) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    func makeUIView(context: Context) -> UITextView {
        let tv = UITextView()
        tv.delegate = context.coordinator
        tv.backgroundColor = .clear
        tv.isEditable = true
        tv.isSelectable = true
        tv.isScrollEnabled = true
        tv.alwaysBounceVertical = true
        tv.allowsEditingTextAttributes = true
        tv.keyboardDismissMode = .interactive
        tv.textContainerInset = UIEdgeInsets(top: 14, left: 14, bottom: 140, right: 14)
        tv.autocapitalizationType = .sentences
        tv.autocorrectionType = .yes
        tv.spellCheckingType = .yes
        tv.dataDetectorTypes = [.link]
        tv.font = UIFont.systemFont(ofSize: baseFontSize)
        tv.textColor = .label
        tv.attributedText = NoteHTMLCodec.attributedString(from: html, baseFontSize: baseFontSize, textColor: .label)
        tv.contentOffset = .zero
        context.coordinator.loadedNoteId = noteId
        context.coordinator.lastEmittedHTML = html
        return tv
    }

    func updateUIView(_ tv: UITextView, context: Context) {
        context.coordinator.parent = self

        // Reload content when switching notes or receiving external HTML changes (e.g. AI/Audio/Table/DateBox/History)
        if context.coordinator.loadedNoteId != noteId || html != context.coordinator.lastEmittedHTML {
            let isNewNote = context.coordinator.loadedNoteId != noteId
            context.coordinator.isProgrammaticUpdate = true
            tv.attributedText = NoteHTMLCodec.attributedString(from: html, baseFontSize: baseFontSize, textColor: .label)
            context.coordinator.loadedNoteId = noteId
            context.coordinator.lastEmittedHTML = html
            if isNewNote {
                tv.setContentOffset(.zero, animated: false)
                tv.selectedRange = NSRange(location: 0, length: 0)
            }
            context.coordinator.isProgrammaticUpdate = false
        }

        if let cmd = pendingCommand {
            apply(cmd, to: tv, coordinator: context.coordinator)
            DispatchQueue.main.async {
                onCommandConsumed()
            }
        }
    }

    private func apply(_ cmd: RichTextCommand, to tv: UITextView, coordinator: Coordinator) {
        switch cmd {
        case .toggleBold:
            toggleTrait(.traitBold, in: tv, coordinator: coordinator)
        case .toggleItalic:
            toggleTrait(.traitItalic, in: tv, coordinator: coordinator)
        case .toggleUnderline:
            toggleIntAttr(.underlineStyle, value: NSUnderlineStyle.single.rawValue, in: tv, coordinator: coordinator)
        case .toggleStrikethrough:
            toggleIntAttr(.strikethroughStyle, value: NSUnderlineStyle.single.rawValue, in: tv, coordinator: coordinator)
        case .setHeading(let level):
            let size: CGFloat = level == 1 ? baseFontSize * 1.45 : (level == 2 ? baseFontSize * 1.25 : baseFontSize)
            let weight: UIFont.Weight = level > 0 ? .bold : .regular
            let font = UIFont.systemFont(ofSize: size, weight: weight)
            applyAttribute(.font, value: font, in: tv, coordinator: coordinator)
        case .setTextColor(let color):
            applyAttribute(.foregroundColor, value: color, in: tv, coordinator: coordinator)
        case .setHighlight(let color):
            if let color {
                applyAttribute(.backgroundColor, value: color, in: tv, coordinator: coordinator)
            } else {
                removeAttribute(.backgroundColor, in: tv, coordinator: coordinator)
            }
        case .insertBullet:
            insertPrefix("• ", in: tv, coordinator: coordinator)
        case .insertChecklist:
            insertPrefix("☐ ", in: tv, coordinator: coordinator)
        case .setAlignment(let align):
            let para = NSMutableParagraphStyle()
            para.alignment = align
            applyAttribute(.paragraphStyle, value: para, in: tv, coordinator: coordinator)
        case .insertPlainText(let text):
            let range = tv.selectedRange
            let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
            let insertAttr = NSAttributedString(string: text, attributes: [
                .font: UIFont.systemFont(ofSize: baseFontSize),
                .foregroundColor: UIColor.label
            ])
            mutable.replaceCharacters(in: range, with: insertAttr)
            commitAttributed(mutable, selection: NSRange(location: range.location + insertAttr.length, length: 0), in: tv, coordinator: coordinator)
        case .insertImage(let img):
            let attachment = NSTextAttachment()
            let maxW = max(180, tv.bounds.width - 40)
            let scale = min(1.0, maxW / max(1, img.size.width))
            attachment.image = img
            attachment.bounds = CGRect(x: 0, y: 0, width: img.size.width * scale, height: img.size.height * scale)
            let imgStr = NSAttributedString(attachment: attachment)
            let range = tv.selectedRange
            let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
            mutable.replaceCharacters(in: range, with: imgStr)
            commitAttributed(mutable, selection: NSRange(location: range.location + 1, length: 0), in: tv, coordinator: coordinator)
        case .undo:
            tv.undoManager?.undo()
        case .redo:
            tv.undoManager?.redo()
        case .scrollToTop:
            tv.setContentOffset(.zero, animated: true)
        case .scrollToBottom:
            let bottomY = max(0, tv.contentSize.height - tv.bounds.height + tv.adjustedContentInset.bottom)
            tv.setContentOffset(CGPoint(x: 0, y: bottomY), animated: true)
        }
    }

    private func toggleTrait(_ trait: UIFontDescriptor.SymbolicTraits, in tv: UITextView, coordinator: Coordinator) {
        let range = tv.selectedRange
        if range.length == 0 {
            let curFont = (tv.typingAttributes[.font] as? UIFont) ?? UIFont.systemFont(ofSize: baseFontSize)
            var traits = curFont.fontDescriptor.symbolicTraits
            if traits.contains(trait) { traits.remove(trait) } else { traits.insert(trait) }
            if let desc = curFont.fontDescriptor.withSymbolicTraits(traits) {
                tv.typingAttributes[.font] = UIFont(descriptor: desc, size: curFont.pointSize)
            }
            return
        }
        let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
        let firstFont = (mutable.attribute(.font, at: range.location, effectiveRange: nil) as? UIFont) ?? UIFont.systemFont(ofSize: baseFontSize)
        let shouldAdd = !firstFont.fontDescriptor.symbolicTraits.contains(trait)
        mutable.enumerateAttribute(.font, in: range, options: []) { val, subRange, _ in
            let f = (val as? UIFont) ?? UIFont.systemFont(ofSize: baseFontSize)
            var traits = f.fontDescriptor.symbolicTraits
            if shouldAdd { traits.insert(trait) } else { traits.remove(trait) }
            if let desc = f.fontDescriptor.withSymbolicTraits(traits) {
                mutable.addAttribute(.font, value: UIFont(descriptor: desc, size: f.pointSize), range: subRange)
            }
        }
        commitAttributed(mutable, selection: range, in: tv, coordinator: coordinator)
    }

    private func toggleIntAttr(_ key: NSAttributedString.Key, value: Int, in tv: UITextView, coordinator: Coordinator) {
        let range = tv.selectedRange
        if range.length == 0 {
            let cur = (tv.typingAttributes[key] as? Int) ?? 0
            tv.typingAttributes[key] = cur == 0 ? value : 0
            return
        }
        let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
        let cur = (mutable.attribute(key, at: range.location, effectiveRange: nil) as? Int) ?? 0
        if cur == 0 {
            mutable.addAttribute(key, value: value, range: range)
        } else {
            mutable.removeAttribute(key, range: range)
        }
        commitAttributed(mutable, selection: range, in: tv, coordinator: coordinator)
    }

    private func applyAttribute(_ key: NSAttributedString.Key, value: Any, in tv: UITextView, coordinator: Coordinator) {
        let range = tv.selectedRange
        if range.length == 0 {
            tv.typingAttributes[key] = value
            return
        }
        let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
        mutable.addAttribute(key, value: value, range: range)
        commitAttributed(mutable, selection: range, in: tv, coordinator: coordinator)
    }

    private func removeAttribute(_ key: NSAttributedString.Key, in tv: UITextView, coordinator: Coordinator) {
        let range = tv.selectedRange
        if range.length == 0 {
            tv.typingAttributes.removeValue(forKey: key)
            return
        }
        let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
        mutable.removeAttribute(key, range: range)
        commitAttributed(mutable, selection: range, in: tv, coordinator: coordinator)
    }

    private func insertPrefix(_ prefix: String, in tv: UITextView, coordinator: Coordinator) {
        let ns = tv.text as NSString
        let lineRange = ns.lineRange(for: tv.selectedRange)
        let mutable = NSMutableAttributedString(attributedString: tv.attributedText)
        let prefixAttr = NSAttributedString(string: prefix, attributes: [
            .font: UIFont.systemFont(ofSize: baseFontSize),
            .foregroundColor: UIColor.label
        ])
        mutable.insert(prefixAttr, at: lineRange.location)
        commitAttributed(mutable, selection: NSRange(location: tv.selectedRange.location + prefix.count, length: 0), in: tv, coordinator: coordinator)
    }

    private func commitAttributed(_ attr: NSAttributedString, selection: NSRange, in tv: UITextView, coordinator: Coordinator) {
        coordinator.isProgrammaticUpdate = true
        tv.attributedText = attr
        tv.selectedRange = selection
        coordinator.isProgrammaticUpdate = false
        coordinator.emitHTML(from: tv)
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: RichTextEditorRepresentable
        var loadedNoteId: String = ""
        var lastEmittedHTML: String = ""
        var isProgrammaticUpdate = false
        private var lastScrollY: CGFloat = 0

        init(_ parent: RichTextEditorRepresentable) {
            self.parent = parent
        }

        func emitHTML(from tv: UITextView) {
            let nextHtml = NoteHTMLCodec.html(from: tv.attributedText)
            lastEmittedHTML = nextHtml
            parent.html = nextHtml
        }

        func textViewDidChange(_ textView: UITextView) {
            guard !isProgrammaticUpdate else { return }
            emitHTML(from: textView)
        }

        func textViewDidChangeSelection(_ textView: UITextView) {
            let range = textView.selectedRange
            if range.length > 0, let ns = textView.text as NSString?, NSMaxRange(range) <= ns.length {
                parent.onSelectionChange(ns.substring(with: range))
            } else {
                parent.onSelectionChange("")
            }
        }

        func scrollViewDidScroll(_ scrollView: UIScrollView) {
            let y = scrollView.contentOffset.y
            let maxScroll = scrollView.contentSize.height - scrollView.bounds.height
            let delta = y - lastScrollY
            lastScrollY = y
            guard maxScroll > scrollView.bounds.height * 0.5, abs(delta) > 4 else { return }
            if delta > 0 {
                parent.onScrollDirectionChange(y >= maxScroll - 8 ? nil : "down")
            } else {
                parent.onScrollDirectionChange(y <= 8 ? nil : "up")
            }
        }
    }
}
