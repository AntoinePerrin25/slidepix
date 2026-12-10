package com.slidepix.bridge

import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Newline-delimited JSON-RPC used by the Node engine. Requests from the IDE and
 * requests from the engine share one stream.
 */
class EngineConnection(
    private val send: (String) -> Unit,
    private val incoming: (method: String, params: JSONObject) -> JSONObject
) {
    private val nextId = AtomicInteger(1)
    private val pending = ConcurrentHashMap<Int, CompletableFuture<JSONObject>>()

    fun call(method: String, params: JSONObject = JSONObject()): CompletableFuture<JSONObject> {
        val id = nextId.getAndIncrement()
        val future = CompletableFuture<JSONObject>()
        pending[id] = future
        val message = JSONObject()
        message.put("id", id)
        message.put("method", method)
        message.put("params", params)
        send(message.toString())
        return future
    }

    fun receive(line: String) {
        if (line.isBlank()) return
        val message = JSONObject(line)
        val method = message.optString("method", "")
        if (method.isNotEmpty() && message.has("id") && !message.has("result") && !message.has("error")) {
            val id = message.getInt("id")
            try {
                val result = incoming(method, message.optJSONObject("params") ?: JSONObject())
                val response = JSONObject()
                response.put("id", id)
                response.put("result", result)
                send(response.toString())
            } catch (error: Exception) {
                val response = JSONObject()
                response.put("id", id)
                response.put("error", error.message ?: error.toString())
                send(response.toString())
            }
            return
        }
        if (!message.has("id")) return
        val id = message.getInt("id")
        val future = pending.remove(id) ?: return
        if (message.has("error")) future.completeExceptionally(IllegalStateException(message.optString("error")))
        else future.complete(message.optJSONObject("result") ?: JSONObject())
    }
}
