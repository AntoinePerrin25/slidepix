package com.slidepix.bridge

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class EngineConnectionTest {
    @Test
    fun callRoundTripsAndIncomingRequestsAreAnswered() {
        val sent = mutableListOf<String>()
        lateinit var connection: EngineConnection
        connection = EngineConnection(
            send = { sent += it },
            incoming = { method, params ->
                assertEquals("applyText", method)
                JSONObject().put("applied", params.getString("text") == "saved\n")
            }
        )
        val future = connection.call("open", JSONObject().put("key", "deck"))
        val request = JSONObject(sent.single())
        connection.receive("""{"id":${request.getInt("id")},"result":{"editorUrl":"http://127.0.0.1/editor"}}""")
        assertEquals("http://127.0.0.1/editor", future.get().getString("editorUrl"))

        connection.receive("""{"id":7,"method":"applyText","params":{"text":"saved\n","baseRevision":"abc"}}""")
        val response = JSONObject(sent.last())
        assertEquals(7, response.getInt("id"))
        assertTrue(response.getJSONObject("result").getBoolean("applied"))
    }
}
