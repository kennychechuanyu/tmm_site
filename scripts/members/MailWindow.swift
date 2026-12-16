import AppKit
import Darwin

// The operator tool passes a private socket on stdout. Never send input back to a console or a file.
var info = stat()
guard fstat(STDOUT_FILENO, &info) == 0,
      [S_IFIFO, S_IFSOCK].contains(info.st_mode & S_IFMT),
      CommandLine.arguments.count == 2 else { exit(2) }
let mode = CommandLine.arguments[1]
let isLogin = mode == "login"
let isCode = mode == "code"
guard isLogin || isCode || mode == "done" || mode == "failure" else { exit(2) }

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let menu = NSMenu()
let edit = NSMenu(title: "編輯")
let item = NSMenuItem()
menu.addItem(item)
item.submenu = edit
for (name, action, shortcut) in [("剪下", "cut:", "x"), ("複製", "copy:", "c"), ("貼上", "paste:", "v"), ("全選", "selectAll:", "a")] {
    edit.addItem(withTitle: name, action: NSSelectorFromString(action), keyEquivalent: shortcut)
}
app.mainMenu = menu

final class InputController: NSObject, NSTextFieldDelegate {
    var fields: [NSTextField] = []
    let hint = NSTextField(labelWithString: "")
    let confirm = NSButton(checkboxWithTitle: "我已刪除曾外洩的舊金鑰，這是新金鑰。", target: nil, action: nil)
    var button: NSButton!
    func addField(to view: NSView, title: String, y: CGFloat, secure: Bool) {
        let label = NSTextField(labelWithString: title)
        label.frame = NSRect(x: 0, y: y+34, width: 420, height: 19)
        label.font = .systemFont(ofSize: 13, weight: .medium)
        view.addSubview(label)
        let field: NSTextField = secure ? NSSecureTextField() : NSTextField()
        field.frame = NSRect(x: 0, y: y, width: 341, height: 27)
        field.font = NSFont.systemFont(ofSize: 15)
        field.placeholderString = secure ? "輸入時會顯示圓點" : "貼上 Login 的完整電子郵件地址"
        field.cell?.isScrollable = true
        field.usesSingleLineMode = true
        field.isEditable = true
        field.isSelectable = true
        field.delegate = self
        view.addSubview(field)
        let paste = NSButton(title: "貼上", target: self, action: #selector(pasteField(_:)))
        paste.tag = fields.count
        paste.frame = NSRect(x: 347, y: y-2, width: 75, height: 32)
        view.addSubview(paste)
        fields.append(field)
    }
    @objc func pasteField(_ sender: NSButton) {
        let field = fields[sender.tag]
        field.window?.makeFirstResponder(field)
        if let editor = field.currentEditor() {
            editor.selectAll(nil)
            editor.paste(nil)
        }
        check()
    }
    func controlTextDidChange(_ notification: Notification) { check() }
    var values: [String] { fields.map { $0.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) } }
    @objc func check() {
        let data = values
        var issue = ""
        if data.count == 2 {
            if data[0].range(of: #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#, options: .regularExpression) == nil {
                issue = "第一欄請填 Brevo 的 SMTP Login。"
            } else if data[1].count < 16 || data[1].count > 512 || data[1].contains("@") ||
                      data[1].lowercased().hasPrefix("xkeysib-") || data[1].contains(where: { $0.isWhitespace }) {
                issue = "第二欄請貼上完整的 Standard SMTP 金鑰。"
            } else if confirm.state != .on {
                issue = "請先撤銷舊金鑰，再勾選確認。"
            }
        } else if data[0].range(of: #"^[0-9]{8}$"#, options: .regularExpression) == nil {
            issue = "請輸入信中的 8 位數字。"
        }
        hint.stringValue = issue.isEmpty ? "✓ 欄位已填妥" : issue
        hint.textColor = issue.isEmpty ? .systemGreen : .secondaryLabelColor
        button.isEnabled = issue.isEmpty
    }
}
let controller = InputController()
let dialog = NSAlert()
dialog.window.title = "My TMM"
if isLogin || isCode {
    dialog.messageText = isLogin ? "TMM · 設定 Brevo 寄信" : "TMM · 確認收到郵件"
    dialog.informativeText = isLogin
        ? "在 Brevo 的 SMTP 分頁複製資料，再按每一欄右邊的「貼上」。請勿輸入信箱密碼。只會向指定的學校信箱寄一封驗收信。"
        : "請在你的學校信箱開啟 TMM mail delivery check。先檢查寄件者和信尾，若有不適合公開的地址，請取消。"
    let view = NSView(frame: NSRect(x: 0, y: 0, width: 422, height: isLogin ? 203 : 88))
    if isLogin {
        controller.addField(to: view, title: "SMTP Login", y: 146, secure: false)
        controller.addField(to: view, title: "Standard SMTP key", y: 79, secure: true)
        controller.confirm.frame = NSRect(x: 0, y: 38, width: 420, height: 24)
        controller.confirm.target = controller
        controller.confirm.action = #selector(InputController.check)
        view.addSubview(controller.confirm)
    } else {
        controller.addField(to: view, title: "TMM 郵件驗收碼", y: 34, secure: true)
    }
    controller.hint.frame = NSRect(x: 0, y: 5, width: 420, height: 21)
    controller.hint.font = .systemFont(ofSize: 12)
    view.addSubview(controller.hint)
    dialog.accessoryView = view
    controller.button = dialog.addButton(withTitle: isLogin ? "驗證連線" : "確認")
    dialog.addButton(withTitle: "取消").keyEquivalent = "\u{1b}"
    dialog.window.initialFirstResponder = controller.fields[0]
    controller.check()
} else {
    dialog.messageText = mode == "done" ? "TMM · 郵件驗收完成" : "TMM · 本次設定未完成"
    dialog.informativeText = mode == "done"
        ? "寄信設定已存入 TMM 專案。網站尚未啟用註冊。"
        : "請查看終端機的步驟名稱。只需要提供出錯的步驟，請勿傳送金鑰或驗收碼。"
    dialog.addButton(withTitle: "關閉")
}
dialog.window.isRestorable = false
dialog.window.collectionBehavior = [.moveToActiveSpace]
if #available(macOS 14, *) { app.activate() } else { app.activate(ignoringOtherApps: true) }
dialog.window.makeKeyAndOrderFront(nil)
dialog.window.orderFrontRegardless()
guard dialog.runModal() == .alertFirstButtonReturn else { exit(3) }
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: controller.values))
