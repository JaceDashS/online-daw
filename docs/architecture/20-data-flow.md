# Data Flow

The editor uses the platform REST API to create and manage collaboration rooms. After joining, the client uses the room socket for live collaboration signals. The playback engine schedules audio from the editor state on the client.

```mermaid
flowchart LR
    A[Editor] --> B[Platform room REST API]
    A[Editor] --> C[Room socket]
    A[Editor] --> D[Local playback engine]
```

The browser uses fetch for platform HTTP requests. In Electron, [desktop HTTP](../design/app/50-desktop-http.md) carries requests and cancellation messages through the preload bridge to the main process.

See [Architecture Overview](10-overview.md).
