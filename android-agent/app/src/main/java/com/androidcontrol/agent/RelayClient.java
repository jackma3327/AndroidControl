package com.androidcontrol.agent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.OutputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

final class RelayClient {
    private final String baseUrl;

    RelayClient(String baseUrl) {
        String trimmed = baseUrl == null ? "" : baseUrl.trim();
        this.baseUrl = trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }

    JSONObject register(JSONObject body) throws Exception {
        return post("/api/agent/register", body);
    }

    JSONObject heartbeat(String agentId, String token, JSONObject body) throws Exception {
        body.put("agentId", agentId);
        body.put("token", token);
        return post("/api/agent/heartbeat", body);
    }

    JSONArray pollCommands(String agentId, String token, long afterSequence) throws Exception {
        URL url = new URL(baseUrl + "/api/agent/" + agentId + "/commands?token=" + token + "&after=" + afterSequence);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestMethod("GET");
        if (conn.getResponseCode() / 100 != 2) {
            throw new IllegalStateException("Relay poll failed: HTTP " + conn.getResponseCode());
        }
        return new JSONArray(read(conn));
    }

    private JSONObject post(String path, JSONObject body) throws Exception {
        URL url = new URL(baseUrl + path);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(15000);
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
        try (OutputStream out = conn.getOutputStream()) {
            out.write(data);
        }
        if (conn.getResponseCode() / 100 != 2) {
            throw new IllegalStateException("Relay request failed: HTTP " + conn.getResponseCode());
        }
        return new JSONObject(read(conn));
    }

    private String read(HttpURLConnection conn) throws Exception {
        try (BufferedReader reader = new BufferedReader(
            new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder out = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) out.append(line);
            return out.toString();
        }
    }
}
