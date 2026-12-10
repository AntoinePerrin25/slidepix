package com.slidepix.intellij

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.event.DocumentEvent
import com.intellij.openapi.editor.event.DocumentListener
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.WindowManager
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.vfs.ex.temp.TempFileSystem
import com.intellij.util.concurrency.AppExecutorUtil
import com.slidepix.bridge.DocumentBridge
import com.slidepix.bridge.EngineConnection
import org.json.JSONArray
import org.json.JSONObject
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class SlidePixEngine {
    private val documents = ConcurrentHashMap<String, OpenDeck>()
    private val pendingUrls = ConcurrentHashMap<String, String>()
    private val guests = ConcurrentHashMap<String, VirtualFile>()
    private val progress = ConcurrentHashMap<Int, ProgressHolder>()
    @Volatile var activeKey: String? = null
    @Volatile private var connection: EngineConnection? = null
    private var process: Process? = null
    private val ready = AtomicBoolean(false)

    fun keyFor(file: VirtualFile): String = guests.entries.firstOrNull { it.value == file }?.key ?: file.url

    fun consumePendingUrl(file: VirtualFile): String? = pendingUrls.remove(keyFor(file))

    fun bind(project: Project, file: VirtualFile, key: String) {
        activeKey = key
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return
        val open = OpenDeck(project, file, document)
        documents[key] = open
        document.addDocumentListener(object : DocumentListener {
            override fun documentChanged(event: DocumentEvent) {
                if (open.applying) return
                val params = JSONObject().put("key", key).put("text", document.text).put("dirty", FileDocumentManager.getInstance().isDocumentUnsaved(document))
                connection?.call("updateText", params)
            }
        })
    }

    fun unbind(file: VirtualFile) {
        val key = keyFor(file)
        documents.remove(key)
        if (activeKey == key) activeKey = documents.keys.firstOrNull()
        connection?.call("close", JSONObject().put("key", key))
    }

    fun open(project: Project, file: VirtualFile, key: String): String {
        ensureStarted()
        val roots = JSONArray()
        val content = com.intellij.openapi.roots.ProjectRootManager.getInstance(project).contentRoots
        if (content.isEmpty()) roots.put(file.parent?.path ?: file.path)
        else content.forEach { roots.put(it.path) }
        val text = documents[key]?.document?.text ?: FileDocumentManager.getInstance().getDocument(file)?.text ?: ""
        val params = JSONObject()
            .put("key", key)
            .put("path", file.path)
            .put("text", text)
            .put("dirty", documents[key]?.let { FileDocumentManager.getInstance().isDocumentUnsaved(it.document) } ?: false)
            .put("linkedRoots", roots)
            .put("settings", SlidePixSettings.getInstance().settings.toJson())
        val result = connection?.call("open", params)?.get(30, TimeUnit.SECONDS) ?: JSONObject()
        activeKey = key
        return result.optString("editorUrl")
    }

    fun command(name: String, key: String?) {
        ensureStarted()
        val params = JSONObject().put("name", name)
        if (key != null) params.put("key", key)
        connection?.call("command", params)
    }

    fun pushSettings() {
        if (!ready.get()) return
        connection?.call("settings", SlidePixSettings.getInstance().settings.toJson())
    }

    private fun ensureStarted() {
        if (ready.get()) return
        synchronized(this) {
            if (ready.get()) return
            start()
        }
    }

    private fun start() {
        val root = installRuntime()
        val node = sequenceOf(root.resolve("node/bin/node"), root.resolve("node/bin/node.exe")).first { Files.exists(it) }
        val engine = root.resolve("engine/engine.cjs")
        val builder = ProcessBuilder(node.toString(), engine.toString())
        builder.environment().apply {
            this["SLIDEPIX_NODE"] = node.toString()
            this["SLIDEPIX_MCP"] = root.resolve("engine/mcp.cjs").toString()
            this["SLIDEPIX_MERGE_DRIVER"] = root.resolve("engine/merge-driver.cjs").toString()
            this["SLIDEPIX_MEDIA"] = root.resolve("media").toString()
            this["SLIDEPIX_ROOT"] = root.toString()
        }
        builder.redirectErrorStream(false)
        val started = builder.start()
        process = started
        val writer = started.outputStream.bufferedWriter()
        val connection = EngineConnection(send = { line ->
            synchronized(writer) {
                writer.write(line)
                writer.newLine()
                writer.flush()
            }
        }, incoming = ::incoming)
        this.connection = connection
        AppExecutorUtil.getAppExecutorService().execute {
            started.errorStream.bufferedReader().useLines { lines -> lines.forEach { SlidePixLog.append(it) } }
        }
        val input = started.inputStream.bufferedReader()
        val first = input.readLine() ?: throw IllegalStateException("SlidePix engine exited before it was ready.")
        if (!first.contains("\"ready\"")) throw IllegalStateException("SlidePix engine did not become ready: $first")
        ready.set(true)
        AppExecutorUtil.getAppExecutorService().execute {
            input.useLines { lines -> lines.forEach { line -> connection.receive(line) } }
        }
        pushSettings()
    }

    private fun incoming(method: String, params: JSONObject): JSONObject {
        return when (method) {
            "writeSetting" -> writeSetting(params)
            "log" -> { SlidePixLog.append(params.optString("message")); JSONObject() }
            "showLog" -> { showLog(); JSONObject() }
            "message" -> { message(params); JSONObject() }
            "confirm" -> jsonChoice("choice", ui { SlidePixDialogs.confirm(project(), params.optString("message"), params.optString("detail"), strings(params.optJSONArray("buttons"))) })
            "input" -> jsonChoice("text", ui { SlidePixDialogs.input(project(), params.optString("title"), params.optString("prompt"), params.optString("value")) })
            "quickPick" -> jsonChoice("id", ui { SlidePixDialogs.pick(project(), params.optString("title"), picks(params)) })
            "openFile" -> jsonChoice("path", ui { SlidePixDialogs.chooseFile(project(), params.optString("title"), extensions(params.optJSONObject("filters")), params.optString("defaultPath").ifBlank { null }) })
            "saveFile" -> jsonChoice("path", ui { SlidePixDialogs.saveFile(project(), params.optString("title"), extensions(params.optJSONObject("filters")).toTypedArray(), params.optString("defaultPath").ifBlank { null }) })
            "pickFolder" -> jsonChoice("path", ui { SlidePixDialogs.chooseFolder(project(), params.optString("title")) })
            "progressStart" -> { progressStart(params); JSONObject() }
            "progressReport" -> { progressReport(params); JSONObject() }
            "progressEnd" -> { progressEnd(params); JSONObject() }
            "clipboardWrite" -> { SlidePixDialogs.clipboardWrite(params.optString("text")); JSONObject() }
            "clipboardRead" -> JSONObject().put("text", SlidePixDialogs.clipboardRead())
            "openExternal" -> { com.intellij.ide.BrowserUtil.browse(params.optString("url")); JSONObject() }
            "openPath" -> { openPath(params.optString("path")); JSONObject() }
            "readText" -> readText(params.optString("key"))
            "applyText" -> applyText(params.optString("key"), params.optString("text"), params.optString("baseRevision"))
            "save" -> save(params.optString("key"))
            "openPresenter" -> { openPresenter(params.optString("url")); JSONObject() }
            "status" -> { status(params.optString("text")); JSONObject() }
            "openGuest" -> openGuest(params)
            "guestReady" -> { guestReady(params.optString("key"), params.optString("url")); JSONObject() }
            "hasOtherEditors" -> JSONObject().put("open", hasOtherEditors(params.optString("key")))
            else -> JSONObject()
        }
    }

    private fun writeSetting(params: JSONObject): JSONObject {
        if (params.optString("key") == "manim.executable") SlidePixSettings.getInstance().settings.manimExecutable = params.optString("value")
        return JSONObject()
    }

    private fun showLog() {
        ApplicationManager.getApplication().invokeLater {
            val project = project() ?: return@invokeLater
            com.intellij.openapi.wm.ToolWindowManager.getInstance(project).getToolWindow("SlidePix")?.show()
        }
    }

    private fun message(params: JSONObject) {
        val text = params.optString("text")
        val level = params.optString("level")
        ApplicationManager.getApplication().invokeLater {
            when (level) {
                "error" -> com.intellij.openapi.ui.Messages.showErrorDialog(project(), text, "SlidePix")
                "warn" -> com.intellij.openapi.ui.Messages.showWarningDialog(project(), text, "SlidePix")
                else -> com.intellij.openapi.ui.Messages.showInfoMessage(project(), text, "SlidePix")
            }
        }
    }

    private fun progressStart(params: JSONObject) {
        val id = params.optInt("progressId")
        val holder = ProgressHolder()
        progress[id] = holder
        ProgressManager.getInstance().run(object : Task.Backgroundable(project(), params.optString("title"), params.optBoolean("cancellable")) {
            override fun run(indicator: ProgressIndicator) {
                holder.indicator = indicator
                while (!holder.done.await(200, TimeUnit.MILLISECONDS)) {
                    if (indicator.isCanceled) {
                        connection?.call("progressCancel", JSONObject().put("progressId", id))
                        break
                    }
                }
            }
        })
    }

    private fun progressReport(params: JSONObject) {
        val holder = progress[params.optInt("progressId")] ?: return
        holder.indicator?.text = params.optString("message")
        if (params.has("increment")) holder.indicator?.fraction = (holder.indicator?.fraction ?: 0.0) + params.optDouble("increment") / 100.0
    }

    private fun progressEnd(params: JSONObject) {
        progress.remove(params.optInt("progressId"))?.done?.countDown()
    }

    private fun openPath(path: String) {
        ApplicationManager.getApplication().invokeLater {
            val project = project() ?: return@invokeLater
            val file = LocalFileSystem.getInstance().refreshAndFindFileByPath(path) ?: return@invokeLater
            FileEditorManager.getInstance(project).openFile(file, true)
        }
    }

    private fun readText(key: String): JSONObject {
        val open = documents[key] ?: return JSONObject().put("text", "").put("dirty", false)
        return JSONObject().put("text", open.document.text).put("dirty", FileDocumentManager.getInstance().isDocumentUnsaved(open.document))
    }

    private fun applyText(key: String, text: String, baseRevision: String): JSONObject {
        val open = documents[key] ?: return JSONObject().put("applied", false).put("text", "")
        val result = java.util.concurrent.atomic.AtomicReference<com.slidepix.bridge.ReplaceResult>()
        ApplicationManager.getApplication().invokeAndWait {
            WriteCommandAction.runWriteCommandAction(open.project) {
                open.applying = true
                try {
                    result.set(DocumentBridge({ open.document.text }, { open.document.setText(it) }).replace(text, baseRevision))
                } finally {
                    open.applying = false
                }
            }
        }
        val applied = result.get()
        return JSONObject().put("applied", applied?.applied == true).put("text", applied?.text ?: open.document.text)
    }

    private fun save(key: String): JSONObject {
        val open = documents[key] ?: return JSONObject().put("ok", false)
        val saved = AtomicBoolean(false)
        ApplicationManager.getApplication().invokeAndWait {
            if (!open.file.isInLocalFileSystem) {
                saved.set(true)
                return@invokeAndWait
            }
            FileDocumentManager.getInstance().saveDocument(open.document)
            saved.set(!FileDocumentManager.getInstance().isDocumentUnsaved(open.document))
        }
        return JSONObject().put("ok", saved.get())
    }

    private fun openPresenter(url: String) {
        ApplicationManager.getApplication().invokeLater {
            PresenterDialog(project(), url).show()
        }
    }

    private fun status(text: String) {
        ApplicationManager.getApplication().invokeLater {
            val project = project() ?: return@invokeLater
            WindowManager.getInstance().getStatusBar(project)?.info = text
        }
    }

    private fun openGuest(params: JSONObject): JSONObject {
        val key = "guest:${params.optString("sessionId")}:${params.optString("relativePath")}"
        val name = params.optString("relativePath").substringAfterLast('/').ifBlank { "guest.slidepix.json" }
        val file = ui {
            val temp = TempFileSystem.getInstance()
            val root = temp.findFileByPath("/") ?: throw IllegalStateException("Temporary file system is unavailable.")
            val directory = temp.findFileByPath("/slidepix-guest") ?: temp.createChildDirectory(this, root, "slidepix-guest")
            val created = temp.findFileByPath("/slidepix-guest/$name") ?: temp.createChildFile(this, directory, name)
            VfsUtil.saveText(created, params.optString("text"))
            created
        }
        guests[key] = file
        return JSONObject().put("key", key)
    }

    private fun guestReady(key: String, url: String) {
        val file = guests[key] ?: return
        pendingUrls[key] = url
        ApplicationManager.getApplication().invokeLater {
            val project = project() ?: return@invokeLater
            FileEditorManager.getInstance(project).openFile(file, true)
        }
    }

    private fun hasOtherEditors(key: String): Boolean {
        val open = documents[key] ?: return false
        return FileEditorManager.getInstance(open.project).getAllEditors(open.file).size > 1
    }

    private fun project(): Project? = documents.values.firstOrNull()?.project
        ?: ProjectManager.getInstance().openProjects.lastOrNull { !it.isDisposed }

    private fun strings(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        return (0 until array.length()).map { array.optString(it) }.filter { it.isNotEmpty() }
    }

    private fun picks(params: JSONObject): List<Pair<String, String>> {
        val items = params.optJSONArray("items") ?: return emptyList()
        return (0 until items.length()).mapNotNull { index ->
            val item = items.optJSONObject(index) ?: return@mapNotNull null
            val id = item.optString("id")
            val label = item.optString("label").ifBlank { id }
            if (id.isBlank()) null else id to label
        }
    }

    private fun jsonChoice(field: String, value: String?): JSONObject {
        val json = JSONObject()
        if (value != null) json.put(field, value)
        return json
    }

    private fun <T> ui(block: () -> T): T {
        if (ApplicationManager.getApplication().isDispatchThread) return block()
        val ref = java.util.concurrent.atomic.AtomicReference<T>()
        val error = java.util.concurrent.atomic.AtomicReference<Throwable>()
        ApplicationManager.getApplication().invokeAndWait {
            try {
                ref.set(block())
            } catch (thrown: Throwable) {
                error.set(thrown)
            }
        }
        error.get()?.let { throw it }
        return ref.get()
    }

    private fun extensions(filters: JSONObject?): Set<String> {
        if (filters == null) return emptySet()
        val values = mutableSetOf<String>()
        for (key in filters.keys()) {
            val array = filters.optJSONArray(key) ?: continue
            for (index in 0 until array.length()) values += array.optString(index).lowercase()
        }
        return values
    }

    private fun installRuntime(): Path {
        val versionRoot = Path.of(System.getProperty("user.home"), ".slidepix", "engine", "0.3.0")
        val manifest = readResource("slidepix-runtime/manifest.txt")
        val stamp = versionRoot.resolve("manifest.txt")
        if (Files.exists(stamp) && Files.readString(stamp) == manifest && Files.exists(versionRoot.resolve("engine/engine.cjs"))) return publishNode(versionRoot)
        Files.createDirectories(versionRoot)
        for (line in manifest.lines()) {
            if (line.isBlank()) continue
            val target = versionRoot.resolve(line)
            Files.createDirectories(target.parent)
            val stream = javaClass.getResourceAsStream("/slidepix-runtime/$line") ?: throw IllegalStateException("Missing bundled SlidePix file $line")
            stream.use { Files.copy(it, target, StandardCopyOption.REPLACE_EXISTING) }
        }
        Files.writeString(stamp, manifest)
        return publishNode(versionRoot)
    }

    private fun publishNode(root: Path): Path {
        val node = sequenceOf(root.resolve("node/bin/node"), root.resolve("node/bin/node.exe")).firstOrNull { Files.exists(it) }
            ?: throw IllegalStateException("The SlidePix plugin does not contain a Node runtime.")
        node.toFile().setExecutable(true)
        val shared = Path.of(System.getProperty("user.home"), ".slidepix", "runtime", "bin", if (node.fileName.toString().endsWith(".exe")) "node.exe" else "node")
        Files.createDirectories(shared.parent)
        Files.copy(node, shared, StandardCopyOption.REPLACE_EXISTING)
        shared.toFile().setExecutable(true)
        return root
    }

    private fun readResource(path: String): String {
        val stream = javaClass.getResourceAsStream("/$path") ?: throw IllegalStateException("SlidePix runtime is not packaged ($path).")
        return stream.use { it.readBytes().toString(Charsets.UTF_8) }
    }

    private class OpenDeck(val project: Project, val file: VirtualFile, val document: Document) {
        @Volatile var applying: Boolean = false
    }

    private class ProgressHolder {
        val done = CountDownLatch(1)
        @Volatile var indicator: ProgressIndicator? = null
    }

    companion object {
        fun getInstance(): SlidePixEngine = ApplicationManager.getApplication().getService(SlidePixEngine::class.java)
    }
}
