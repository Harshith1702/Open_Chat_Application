# Open Chat - Real-Time Room-Based Chat Application

A real-time chat application with room-based architecture, built with **Node.js**, **Express**, and **Socket.IO**. It supports public and private rooms, typing indicators, and consistent light and dark themes on mobile, tablet, and desktop.

---

## Table of Contents
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [System Architecture](#system-architecture)
- [How to Run Locally](#how-to-run-locally)
- [Live Demo](#live-demo)
- [Screenshots](#screenshots)
- [Learning Outcomes](#learning-outcomes)
- [Security Considerations](#security-considerations)
- [Future Enhancements](#future-enhancements)
- [Contributing](#contributing)
- [License](#license)
- [Support](#support)

---

## Features

### Room-Based Chat System
- Create custom chat rooms with unique names
- Browse all available rooms before joining
- Switch rooms without reloading the page
- Rooms are temporary and exist only while users are active (no database required)
- Rooms are automatically deleted when the last user leaves or when the room creator exits

### Public & Private Rooms
- **Public Rooms**: Open for anyone to join
- **Private Rooms**: Password-protected for exclusive access
- Server-side password validation ensures security

### Room Management
- Room creator becomes the owner with special privileges
- Owner name displayed in room listings
- Set maximum user limits per room (2-100 users)
- Visual occupancy indicators (e.g., `3 / 10`)
- System-wide limit of 101 rooms to prevent overload

### User Experience
- Unique usernames required within each room
- Real-time typing indicators ("User is typing...")
- Live user count updates
- Room status indicators (Public/Private)
- Available slots visualization
- Instant join/leave notifications

### UI
- Dark and light themes: follows your system setting by default, toggle to switch, choice saved in your browser
- Fully responsive design (mobile, tablet, desktop)
- Keyboard-accessible dialogs and inline error feedback
- Connection status and reconnection feedback
- A scrolling conversation with the latest 300 messages retained on screen
- Clear visual hierarchy

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | HTML5, CSS3, Vanilla JavaScript |
| **Backend** | Node.js, Express.js |
| **Real-time** | Socket.IO (WebSocket) |
| **Deployment** | Render (Cloud Platform) |

---

## Project Structure
```
Open_Chat_Application/
│
├── uiLayer/                   # Frontend files
│   ├── homeView.html          # Main chat interface
│   ├── design.css             # Shared theme tokens and responsive layout
│   └── realtime.js            # Client-side Socket.IO logic
│
├── rtrpServer.js              # Express + Socket.IO server
├── package.json               # Dependencies
├── package-lock.json
│
├── docs/                      # Documents
│   ├── report.docx
│   └── abstract.pdf
│
├── presentations/             # PPTs
│   ├── review-1.pptx
│   └── review-2.pptx
│
├── screenshots/               # UI screenshots
│   ├── chat-room.png
│   ├── create-room.png
│   ├── desktop-view.png
│   ├── mobile-view.png
│   ├── render-deploy.png
│   └── websocket-101.png
│
└── README.md
```

---

## System Architecture
```
┌─────────────┐          HTTP/WebSocket          ┌─────────────┐
│   Browser   │ ◄──────────────────────────────► │   Node.js   │
│  (Client)   │                                  │    Server   │
└─────────────┘                                  └─────────────┘
      │                                                 │
      │  1. HTTP GET (homeView.html)                    │
      │────────────────────────────────────────────────►│
      │                                                 │
      │  2. Establish WebSocket Connection              │
      │◄ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ►│
      │                                                 │
      │  3. Create/Join Room                            │
      │────────────────────────────────────────────────►│
      │                                                 │
      │  4. Real-time Messages & Updates                │
      │◄────────────────────────────────────────────────│
```

**Key Components:**
- **Client**: Sends messages, joins rooms, displays UI
- **Server**: Manages rooms, broadcasts messages, validates actions
- **Socket.IO**: Maintains persistent WebSocket connections
- **Room Manager**: Tracks active rooms, users, and metadata

---

## How to Run Locally

### Prerequisites
- Node.js (v20 or higher)
- npm (Node Package Manager)

### Installation Steps

1. **Clone the repository:**
```bash
git clone https://github.com/Harshith1702/Open_Chat_Application.git
```

2. **Navigate to project directory:**
```bash
cd Open_Chat_Application
```

3. **Install dependencies:**
```bash
npm install
```

4. **Start the server:**
```bash
npm start
```

5. **Open in browser:**
```
http://localhost:4000
```

The UI and Socket.IO are served by the same server. For a UI hosted on another origin, set `ALLOWED_ORIGINS` to a comma-separated list of allowed origins, e.g. `ALLOWED_ORIGINS=https://myapp.onrender.com`. Rooms are held in memory and require a single server process; a server restart clears them.

### Validation and performance

Run `npm test` for server integration checks, and `npm run test:ui` for the browser suite (Microsoft Edge must be installed, or change the browser channel in `playwright.config.js`). The browser suite covers both themes at 320, 390, and 1440 pixels, private rooms, messages, reconnecting, and bounded message rendering.

Room membership changes send one room summary to lobby subscribers instead of broadcasting all rooms and user lists to every connection. Passwords stay on the server. Typing events are sent only when typing state changes. Room cards are reused. Your messages render immediately and clear the composer without waiting for a network round trip; acknowledgements update delivery status in the background. Failed messages retain a retry action, and message IDs prevent duplicate delivery on retries. Incoming messages are batched per animation frame; the screen retains at most 300 messages. Static CSS and JavaScript support conditional caching for an hour; HTML revalidates.

The integration suite includes a controlled fixture of 100 rooms with 10 members each: the old full-list JSON payload is 55,971 bytes and the summary is 95 bytes. This measures the room-update payload only, not overall page speed. Hosting cold starts, network latency, and deployment capacity require separate measurement.

---

## Live Demo

**[Try Open Chat Live](https://open-chat-application-ubti.onrender.com)**

> **Note:** Hosted on Render's free tier. Initial load may take 30-60 seconds if the service is idle.

---

## Screenshots

### Desktop View
![Desktop Chat Interface](screenshots/desktop-view.png)

*Layout with room list and chat area*
<br><br>
### Mobile View

<p align="center">
  <img src="screenshots/mobile-view.png" width="300">
</p>

*Optimized for touch interactions and smaller screens*
<br><br>
### Create Room Interface
![Create Room Modal](screenshots/create-room.png)

*Room creation with all options visible*
<br><br>
### Active Chat Room
![Chat Room in Action](screenshots/chat-room.png)

*Real-time messaging with typing indicators and user list*
<br><br>
### WebSocket Connection
![WebSocket 101 Protocol](screenshots/websocket-101.png)

*Browser DevTools showing an active WebSocket (HTTP 101 upgrade) connection via Socket.IO*
<br><br>
### Cloud Deployment
![Render Deployment Dashboard](screenshots/render-deploy.png)

*Live deployment on Render platform*

---

## Learning Outcomes

This project demonstrates proficiency in:

- **WebSocket Communication** - Bidirectional real-time data transfer
- **Event-Driven Architecture** - Socket.IO event handling
- **State Management** - Client-side and server-side synchronization
- **Responsive Design** - Mobile-first CSS approach
- **Room-Based Architecture** - Multi-room chat system design
- **Security Fundamentals** - Password validation, input sanitization
- **Cloud Deployment** - Auto-deployed on Render via GitHub integration
- **Git Workflow** - Version control and collaboration

---

## Security Considerations

- Server-side room password validation
- Basic input validation to prevent malformed data
- Controlled room limits to avoid server overload
- No persistent storage (reduces attack surface)
- Socket.IO CORS restricted to origins listed in `ALLOWED_ORIGINS`

> Note: This project focuses on real-time systems learning, not production-grade security.

---

## Future Enhancements

- **Private Direct Messaging**: One-to-one conversations using `socket.to(targetSocketId).emit()`. Leverages existing Socket.IO infrastructure
- **Message Reactions & Emojis**: Per-message emoji reactions stored in room state and broadcast on interaction
- **File and Image Sharing**: Base64 encoding for small files over Socket.IO, or multipart HTTP upload for larger assets
- **Room Moderation Tools**: Owner can kick users, set message rate limits, and transfer ownership
- **Enhanced Room Discovery**: Search filters, sorting by activity, and room categories
- **Horizontal Scalability**: Socket.IO Redis Adapter to synchronize events across multiple server instances behind a load balancer

> **Design note**: This project intentionally avoids persistent databases and user authentication. Rooms exist only while users are active, and all data disappears on disconnect.

---

## Contributing

Contributions are welcome! Please follow these steps:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit changes (`git commit -m 'Add AmazingFeature'`)
4. Push to branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

---

## Academic Note

This project is shared publicly for **educational and demonstration purposes**.

**Academic Integrity Guidelines:**
- Cloning for learning and reference is encouraged
- Fork and modify for personal projects
- Direct submission as academic work may violate institutional policies
- Always cite sources and give proper attribution

---

## Author

**Padakanti Harshith**  
B.Tech Computer Science and Engineering  
GitHub: [@Harshith1702](https://github.com/Harshith1702)

---

## License

This project is licensed under the **MIT License**. See the [LICENSE](LICENSE) file for details.

---

## Acknowledgments

- Socket.IO documentation and community
- Render for free hosting services
- Open-source contributors and testers

---

## Support

Found a bug? Have suggestions?
- [Report Issues](https://github.com/Harshith1702/Open_Chat_Application/issues)
- [Feature Requests](https://github.com/Harshith1702/Open_Chat_Application/issues/new)
- Star this repo if you found it helpful!

---

<div align="center">

**Built by Harshith**

[![GitHub Stars](https://img.shields.io/github/stars/Harshith1702/Open_Chat_Application?style=social)](https://github.com/Harshith1702/Open_Chat_Application)
[![GitHub Forks](https://img.shields.io/github/forks/Harshith1702/Open_Chat_Application?style=social)](https://github.com/Harshith1702/Open_Chat_Application/fork)

</div>
