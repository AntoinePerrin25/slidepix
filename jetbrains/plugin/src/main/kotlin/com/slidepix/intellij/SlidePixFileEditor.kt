package com.slidepix.intellij

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorLocation
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.jcef.JBCefApp
import com.intellij.ui.jcef.JBCefBrowser
import java.awt.BorderLayout
import java.beans.PropertyChangeListener
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel

class SlidePixFileEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile): Boolean = file.name.endsWith(".slidepix.json")

    override fun createEditor(project: Project, file: VirtualFile): FileEditor = SlidePixFileEditor(project, file)

    override fun getEditorTypeId(): String = "slidepix-deck"

    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.PLACE_BEFORE_DEFAULT_EDITOR
}

class SlidePixFileEditor(private val project: Project, private val file: VirtualFile) : UserDataHolderBase(), FileEditor {
    private val panel = JPanel(BorderLayout())
    private var browser: JBCefBrowser? = null

    init {
        if (!JBCefApp.isSupported()) {
            panel.add(JLabel("SlidePix needs JCEF, which this IDE runtime does not provide."))
        } else {
            val view = JBCefBrowser()
            browser = view
            panel.add(view.component, BorderLayout.CENTER)
            val engine = SlidePixEngine.getInstance()
            val pending = engine.consumePendingUrl(file)
            val key = engine.keyFor(file)
            engine.bind(project, file, key)
            val url = pending ?: engine.open(project, file, key)
            view.loadURL(url)
        }
    }

    override fun getComponent(): JComponent = panel

    override fun getPreferredFocusedComponent(): JComponent = browser?.component ?: panel

    override fun getName(): String = "SlidePix"

    override fun setState(state: FileEditorState) {}

    override fun isModified(): Boolean = false

    override fun isValid(): Boolean = file.isValid

    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}

    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}

    override fun getFile(): VirtualFile = file

    override fun getCurrentLocation(): FileEditorLocation? = null

    override fun dispose() {
        browser?.let { Disposer.dispose(it) }
        SlidePixEngine.getInstance().unbind(file)
    }
}
