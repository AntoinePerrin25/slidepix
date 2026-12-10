package com.slidepix.intellij

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage

@State(name = "SlidePixSettings", storages = [Storage("slidepix.xml")])
class SlidePixSettings : PersistentStateComponent<SlidePixSettings.State> {
    val settings = State()

    override fun getState(): State = settings

    override fun loadState(state: State) {
        settings.manimExecutable = state.manimExecutable
        settings.liveDisplayName = state.liveDisplayName
        settings.liveRelayMode = state.liveRelayMode
        settings.liveRelayUrls = state.liveRelayUrls
        settings.liveRequireApproval = state.liveRequireApproval
        settings.selectionHighlight = state.selectionHighlight
    }

    class State {
        var manimExecutable: String = ""
        var liveDisplayName: String = ""
        var liveRelayMode: String = "default"
        var liveRelayUrls: String = ""
        var liveRequireApproval: Boolean = true
        var selectionHighlight: String = "dim-and-blink"
    }

    companion object {
        fun getInstance(): SlidePixSettings = ApplicationManager.getApplication().getService(SlidePixSettings::class.java)
    }
}
