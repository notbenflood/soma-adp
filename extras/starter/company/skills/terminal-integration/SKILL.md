---
name: "terminal-integration"
slug: "terminal-integration"
key: "soma-adp/starter/terminal-integration"
description: "Implement or verify client-side terminal embedding, input, rendering, and reconnect behavior, including SwiftTerm-based apps."
---

# Terminal integration

Use for client-side terminal emulation and rendering in an approved project. Confirm the target platforms and the host application's existing terminal library, terminal protocol, and transport. For Swift projects using SwiftTerm, use its checked-in version and the project's existing embedding pattern.

## Terminal behavior

- **Character Encoding**: UTF-8, Unicode support with proper rendering of international characters and emojis
- **Terminal Modes**: Raw mode, cooked mode, and application-specific terminal behavior
- **Scrollback Management**: Efficient buffer management for large terminal histories with search capabilities
- **Input Handling**: Keyboard input processing, special key combinations, and paste operations
- **Selection and Copy**: Text selection handling, clipboard integration, and accessibility support

## Rendering and connections

- **Threading**: Proper background processing for terminal I/O without blocking UI updates
- **Connection State**: Terminal behavior during connection, disconnection, and reconnection scenarios
- **Error Handling**: Terminal display of connection errors, authentication failures, and network issues
- Verify cleanup, reconnect behavior, and session state on the normal application entry points. Test large scrollback, Unicode width, paste and keyboard behavior, and assistive technology where applicable. Keep terminal I/O off the UI thread and measure rendering under realistic output.

Source: Paperclip Terminal Integration Specialist instructions.
