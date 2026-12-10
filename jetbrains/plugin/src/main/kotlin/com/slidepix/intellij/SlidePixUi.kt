package com.slidepix.intellij

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import org.json.JSONArray
import org.json.JSONObject
import java.awt.BorderLayout
import java.awt.Dimension
import java.awt.datatransfer.StringSelection
import javax.swing.JCheckBox
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JTextField

object SlidePixLog {
    private val text = StringBuilder()
    private val areas = mutableListOf<JBTextArea>()

    fun append(line: String) {
        text.append(line).append('\n')
        for (area in areas) {
            area.append(line)
            area.append("\n")
            area.caretPosition = area.document.length
        }
    }

    fun attach(area: JBTextArea) {
        area.text = text.toString()
        areas += area
    }
}

class SlidePixLogToolWindow : ToolWindowFactory {
    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val area = JBTextArea()
        area.isEditable = false
        SlidePixLog.attach(area)
        val content = ContentFactory.getInstance().createContent(JBScrollPane(area), "", false)
        toolWindow.contentManager.addContent(content)
    }
}

class SlidePixCommandAction : AnAction() {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun actionPerformed(event: AnActionEvent) {
        val id = event.actionManager.getId(this) ?: return
        val engineName = when (val name = id.removePrefix("slidepix.")) {
            "configureGitCollaboration" -> "configureGit"
            "removeGitCollaboration" -> "removeGit"
            else -> name
        }
        val project = event.project
        val key = when (engineName) {
            "createDeck" -> selectedPath(event) ?: project?.basePath
            "showLog", "joinLive", "configureMcp" -> null
            else -> SlidePixEngine.getInstance().activeKey
        }
        SlidePixEngine.getInstance().command(engineName, key)
    }

    private fun selectedPath(event: AnActionEvent): String? {
        return event.getData(CommonDataKeys.VIRTUAL_FILE)?.path
    }
}

class OpenAsTextAction : AnAction() {
    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT

    override fun update(event: AnActionEvent) {
        val file = event.getData(CommonDataKeys.VIRTUAL_FILE)
        event.presentation.isEnabledAndVisible = file?.name?.endsWith(".slidepix.json") == true
    }

    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        val file = event.getData(CommonDataKeys.VIRTUAL_FILE) ?: return
        FileEditorManager.getInstance(project).setSelectedEditor(file, "text-editor")
    }
}

class SlidePixConfigurable : Configurable {
    private val manim = JTextField()
    private val displayName = JTextField()
    private val relayMode = JComboBox(arrayOf("default", "custom", "disabled"))
    private val relayUrls = JTextField()
    private val approval = JCheckBox("Require approval before a guest can edit")
    private val highlight = JComboBox(arrayOf("dim-and-blink", "outline", "dim-others", "blink"))

    override fun getDisplayName(): String = "SlidePix"

    override fun createComponent(): JComponent {
        val panel = JPanel(BorderLayout())
        val form = JPanel()
        form.layout = java.awt.GridLayout(0, 1)
        form.add(JLabel("Manim executable"))
        form.add(manim)
        form.add(JLabel("Live display name"))
        form.add(displayName)
        form.add(JLabel("Live relay mode"))
        form.add(relayMode)
        form.add(JLabel("Live relay URLs, comma-separated"))
        form.add(relayUrls)
        form.add(approval)
        form.add(JLabel("Selection highlight"))
        form.add(highlight)
        panel.add(form, BorderLayout.NORTH)
        reset()
        return panel
    }

    override fun isModified(): Boolean = read() != SlidePixSettings.getInstance().settings.snapshot()

    override fun apply() {
        SlidePixSettings.getInstance().settings.apply(read())
        SlidePixEngine.getInstance().pushSettings()
    }

    override fun reset() {
        val state = SlidePixSettings.getInstance().settings
        manim.text = state.manimExecutable
        displayName.text = state.liveDisplayName
        relayMode.selectedItem = state.liveRelayMode
        relayUrls.text = state.liveRelayUrls
        approval.isSelected = state.liveRequireApproval
        highlight.selectedItem = state.selectionHighlight
    }

    private fun read(): SettingsSnapshot = SettingsSnapshot(
        manim.text.trim(),
        displayName.text.trim(),
        relayMode.selectedItem?.toString() ?: "default",
        relayUrls.text.trim(),
        approval.isSelected,
        highlight.selectedItem?.toString() ?: "dim-and-blink"
    )
}

data class SettingsSnapshot(
    val manimExecutable: String,
    val liveDisplayName: String,
    val liveRelayMode: String,
    val liveRelayUrls: String,
    val liveRequireApproval: Boolean,
    val selectionHighlight: String
)

fun SlidePixSettings.State.snapshot(): SettingsSnapshot = SettingsSnapshot(
    manimExecutable, liveDisplayName, liveRelayMode, liveRelayUrls, liveRequireApproval, selectionHighlight
)

fun SlidePixSettings.State.apply(snapshot: SettingsSnapshot) {
    manimExecutable = snapshot.manimExecutable
    liveDisplayName = snapshot.liveDisplayName
    liveRelayMode = snapshot.liveRelayMode
    liveRelayUrls = snapshot.liveRelayUrls
    liveRequireApproval = snapshot.liveRequireApproval
    selectionHighlight = snapshot.selectionHighlight
}

internal fun SlidePixSettings.State.toJson(): JSONObject {
    val urls = JSONArray()
    liveRelayUrls.split(',', '\n').map { it.trim() }.filter { it.isNotEmpty() }.forEach { urls.put(it) }
    return JSONObject()
        .put("manimExecutable", manimExecutable)
        .put("liveDisplayName", liveDisplayName)
        .put("liveRelayMode", liveRelayMode)
        .put("liveRelayUrls", urls)
        .put("liveRequireApproval", liveRequireApproval)
        .put("selectionHighlight", selectionHighlight)
}

internal class ChoiceDialog(project: Project?, title: String, items: List<Pair<String, String>>) : DialogWrapper(project) {
    private val list = JBList(items.map { it.second })
    private val ids = items.map { it.first }
    init {
        this.title = title
        init()
    }

    override fun createCenterPanel(): JComponent = JBScrollPane(list).apply { preferredSize = Dimension(480, 240) }

    fun choice(): String? = ids.getOrNull(list.selectedIndex)
}

internal class PresenterDialog(project: Project?, url: String) : DialogWrapper(project, false) {
    private val browser = if (JBCefApp.isSupported()) JBCefBrowser(url) else null
    init {
        title = "SlidePix Presenter"
        init()
    }

    override fun createCenterPanel(): JComponent {
        val component = browser?.component ?: JLabel("JCEF is not available.")
        component.preferredSize = Dimension(1100, 700)
        return component
    }

    override fun dispose() {
        browser?.let { com.intellij.openapi.util.Disposer.dispose(it) }
        super.dispose()
    }
}

internal object SlidePixDialogs {
    fun confirm(project: Project?, message: String, detail: String?, buttons: List<String>): String? {
        val text = if (detail.isNullOrBlank()) message else "$message\n\n$detail"
        val index = Messages.showDialog(project, text, "SlidePix", buttons.toTypedArray(), 0, null)
        return buttons.getOrNull(index)
    }

    fun input(project: Project?, title: String, prompt: String, value: String): String? {
        return Messages.showInputDialog(project, prompt, title, null, value, null)
    }

    fun pick(project: Project?, title: String, items: List<Pair<String, String>>): String? {
        if (items.isEmpty()) return null
        val dialog = ChoiceDialog(project, title, items)
        if (!dialog.showAndGet()) return null
        return dialog.choice()
    }

    fun chooseFile(project: Project?, title: String, extensions: Set<String>, defaultPath: String?): String? {
        val descriptor = FileChooserDescriptor(true, false, false, false, false, false).withTitle(title)
        if (extensions.isNotEmpty()) descriptor.withFileFilter { file -> extensions.contains(file.extension?.lowercase()) }
        val base = defaultPath?.let { LocalFileSystem.getInstance().findFileByPath(it) }
        return FileChooser.chooseFile(descriptor, project, base)?.path
    }

    fun saveFile(project: Project?, title: String, extensions: Array<String>, defaultPath: String?): String? {
        val descriptor = FileSaverDescriptor(title, "", *extensions)
        val base = defaultPath?.let { LocalFileSystem.getInstance().findFileByPath(it.substringBeforeLast('/', it)) }
        val name = defaultPath?.substringAfterLast('/') ?: ""
        return FileChooserFactory.getInstance().createSaveFileDialog(descriptor, project).save(base, name)?.file?.path
    }

    fun chooseFolder(project: Project?, title: String): String? {
        val descriptor = FileChooserDescriptor(false, true, false, false, false, false).withTitle(title)
        return FileChooser.chooseFile(descriptor, project, null)?.path
    }

    fun clipboardWrite(text: String) {
        java.awt.Toolkit.getDefaultToolkit().systemClipboard.setContents(StringSelection(text), null)
    }

    fun clipboardRead(): String {
        val clipboard = java.awt.Toolkit.getDefaultToolkit().systemClipboard
        if (!clipboard.isDataFlavorAvailable(java.awt.datatransfer.DataFlavor.stringFlavor)) return ""
        return clipboard.getData(java.awt.datatransfer.DataFlavor.stringFlavor) as? String ?: ""
    }
}
