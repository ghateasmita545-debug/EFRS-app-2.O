# EFRS (Emergency Family Rescue System)

EFRS is a high-fidelity, mobile-first prototype designed as a **Disaster Management Web Application**. Built to meet advanced **DTIL (Design Thinking and Innovation Lab)** standards, the project demonstrates real-time state tracking, QR-based individual identification, and cross-platform UI/UX utilizing custom glassmorphism.

## 🔹 DTIL Integration Framework

This project was built from the ground up based on strict DTIL evaluation methodologies:

### 1. Empathy
*Families get separated during disasters → emotional stress.*
During catastrophic events—such as wars, sudden floods, and severe earthquakes—families are often split up in the chaos. The overwhelming emotional stress of not knowing where dependents are, or if they are safe, is a critical humanitarian issue that requires immediate mitigation.

### 2. Problem Definition
*No fast way to identify and reunite members.*
Rescue teams and relief camps face extreme disorganization. There is no fast, offline-capable, and reliable digital database system to quickly identify a found individual, verify their family origin, and immediately execute an alert to reunite them with their guardians.

### 3. Ideation
*QR-based identification + tracking + alerts system.*
To solve this, we ideated a lightweight, mobile-first web app that allows a Family Head to pre-register dependents and set an agreed-upon safe meeting point. The app dynamically generates structured JSON QR codes for each dependent. A centralized status hub displays exactly who is safe, who is searching, and who is missing.

### 4. Prototype
*Working web app with registration, QR, tracking, and rescue simulation.*
This repository contains the working prototype. Features include:
- **Offline-First Resilience**: Full `navigator.onLine` state awareness with decoupled `localStorage` logic. 
- **Scanning Simulation**: Rescue components ping simulated QR payloads.
- **Complex State Analytics**: Members shift dynamically between `Safe`, `Searching`, and `Missing` states, driving interface feedback loops (such as automated emergency alerts).
- **Clean Architecture**: Advanced javascript utilizing DOM mutation algorithms (`document.createElement()`) rather than strings, ensuring top-tier performance on low-end devices in an emergency.

## Structure and Capabilities
- `index.html`: Contains all application views mapped as "screens", providing a native single-page application feel.
- `style.css`: Powers the glassmorphic aesthetics, deep shadows, CSS animations, and variable-driven layout system.
- `app.js`: Houses the object-oriented state engine, pagination tracking, simulated tracking algorithms, and scanner timeouts.
