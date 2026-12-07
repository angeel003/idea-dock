# Idea Dock · Dashboard PWA Estático

**Idea Dock** es una Progressive Web App (PWA) minimalista en modo oscuro Bento diseñada como centro de control diario para escritorio o móvil en horizontal. Funciona **100% en el navegador** (HTML5, CSS3 y ES Modules vanilla), sin frameworks, sin paso de compilación, sin base de datos y **sin secretos en el código**.

---

## Características principales

- **Privacidad total (`localStorage`)**: Todas las URLs privadas de calendario y la API Key de IA se guardan únicamente en el navegador mediante `localStorage`. Incluye exportación e importación en JSON para mover tu configuración entre dispositivos.
- **Agenda unificada (Hoy + 3 días)**: Combina eventos de **Apple Calendar** y **Microsoft Teams / Outlook** a partir de sus enlaces `.ics` privados.
  - Conversión automática de `webcal://` a `https://`.
  - Descarga directa con respaldo automático mediante `CORS_PROXY_URL` si el servidor bloquea CORS.
  - Soporte de zonas horarias (`Europe/Madrid` y `TZID` de Windows/IANA) y recurrencias básicas (`RRULE` diario, semanal y mensual).
  - Refresco manual y actualización automática cada 5 minutos.
- **Barra superior en tiempo real**: Reloj digital con segundos, fecha en español, cuenta atrás dinámica hasta la próxima reunión (o tiempo restante de la reunión en curso) e indicador de sincronización.
- **Resumen Inteligente del Día y Asistente de Voz/Chat IA**:
  - Compatible con **OpenRouter** o cualquier endpoint compatible con **OpenAI** (`${LLM_BASE_URL}/chat/completions`).
  - Reconocimiento de voz en español (`es-ES`) mediante Web Speech API, campo de texto alternativo y lectura en voz alta (`speechSynthesis`) activable/silenciable.
- **Notas Rápidas**: Bloc persistente automático en `localStorage`.
- **Modo Demo**: Carga instantánea de eventos ficticios para probar la interfaz antes de introducir tus datos reales.
- **Bloqueo con contraseña y recuerdo de dispositivo**: Puedes proteger el acceso generando un hash SHA-256 en **Ajustes → Seguridad y Contraseña de Acceso** y pegándolo en `js/auth-config.js` (`PUBLIC_LOCK_HASH`) antes de subir a GitHub Pages, sin guardar la contraseña en claro en el código.
- **Modo pantalla secundaria deslizable (6 vistas independientes)**: Navega deslizando lateralmente (o desde la barra inferior) entre **Monitor PC** (anillos SVG y gráficas en tiempo real de CPU, RAM, Disco, Wi-Fi/Red, GPU 0, GPU 1 y Batería), **Música** (con carátula real, botón Play/Pausa sincronizado, barra de progreso, selector de **playlists recientes/rápidas** con Spotify PKCE opcional y **volumen exclusivo de la app de música**), **Discord Voz** (participantes brillando en verde al hablar vía RPC local, Silenciar/Ensordecer/Salir mediante RPC o atajos globales y cambio rápido de canal), **Procesos** (con filtro de apps abiertas y botón seguro para cerrar programas), **Agenda** e **IA & Notas**, además de botón de **Pantalla completa**.
- **Conexión PC / PhoneBox (Opcional - Desactivado por defecto)**: Agente local ligero y de bajo consumo para Windows (`pc-agent/phonebox-agent.js` + `pc-agent/win-helper.ps1` con auto-hibernación tras 45 s de inactividad y límite V8 de 64 MB). Mientras esté desactivado en Ajustes, la web no realiza ninguna petición de red local.

---

## Estructura del proyecto

```text
├── index.html               # Estructura principal, modal de Ajustes y modal de Procesos
├── manifest.json            # Manifiesto PWA (standalone, landscape)
├── sw.js                    # Service Worker para caché offline del shell
├── icon.svg                 # Icono vectorial de la PWA
├── iniciar-idea-dock.bat    # Lanzador rápido local de la web (puerto 8080)
├── iniciar-phonebox-pc.bat  # Lanzador del agente de métricas y control en Windows
├── pc-agent/
│   ├── phonebox-agent.js    # Agente local Node.js sin dependencias (bajo consumo RAM)
│   └── win-helper.ps1       # Helper persistente con auto-hibernación (SMTC, carátula, volumen por app)
├── css/
│   └── styles.css           # Diseño Bento minimalista oscuro (#0A0D14)
└── js/
    ├── app.js               # Orquestador principal, bloqueo SHA-256, estado y localStorage
    ├── auth-config.js       # Hash público opcional para bloquear el acceso en GitHub Pages
    ├── ics-parser.js        # Descarga, CORS fallback y parser iCalendar (.ics)
    ├── ai-voice.js          # Cliente OpenAI/OpenRouter y Web Speech API
    └── pc-bridge.js         # Puente opcional hacia PhoneBox (inactivo por defecto)
```

---

## Despliegue en GitHub Pages (sin `npm` ni build)

1. Sube todos los archivos de la raíz de este proyecto a un repositorio de GitHub.
2. Ve a **Settings → Pages** en tu repositorio.
3. En **Source**, selecciona **Deploy from a branch**, elige tu rama (`main`) y la carpeta `/ (root)`.
4. Abre la URL de GitHub Pages generada (`https://<usuario>.github.io/<repositorio>/`).

Para desarrollo local puedes servir la carpeta con cualquier servidor estático:

```bash
python -m http.server 8080
```

---

## Cómo obtener tus enlaces `.ics` privados

### Apple Calendar (iCloud)
1. Abre **Calendario** en iCloud web (`icloud.com/calendar`) o en macOS/iOS.
2. Pulsa el icono de compartir junto al calendario deseado y activa **Calendario público**.
3. Copia la URL (`webcal://...`) y pégala en Ajustes → `APPLE_ICS_URL` (Idea Dock la convierte a `https://` automáticamente).

### Microsoft Teams / Outlook (Office 365)
1. Abre Outlook Web (`outlook.office.com` o `outlook.live.com`) → **Configuración (⚙️) → Calendario → Calendarios compartidos**.
2. En **Publicar un calendario**, selecciona tu calendario y el nivel de detalle, y pulsa **Publicar**.
3. Copia el enlace **ICS** (`https://.../reachcalendar.ics`) y pégalo en Ajustes → `TEAMS_ICS_URL`.

---

## Configuración de IA y Proxy CORS

- **Endpoint base (`LLM_BASE_URL`)**: Por defecto `https://openrouter.ai/api/v1` (también puedes usar `https://api.openai.com/v1` u otro proveedor compatible).
- **API Key (`LLM_API_KEY`)**: Tu clave personal (se almacena solo en `localStorage`).
- **Modelo (`LLM_MODEL`)**: Por defecto `google/gemini-2.5-flash`.
- **Proxy CORS (`CORS_PROXY_URL`)**: Por defecto `https://api.allorigins.win/raw?url=`. Solo se utiliza como respaldo si el navegador bloquea la descarga directa del `.ics`.

---

## Instalación como PWA

- **Escritorio (Chrome / Edge)**: Haz clic en el icono de **Instalar** en la barra de direcciones.
- **Android / iOS**: Abre el menú del navegador y selecciona **Añadir a pantalla de inicio** / **Instalar aplicación** para abrir Idea Dock en modo `standalone` y orientación horizontal.

---

## Activar Monitor de PC / PhoneBox (CPU, RAM, GPU, Procesos y Música)

1. En tu PC Windows, ejecuta **`iniciar-phonebox-pc.bat`** (doble clic). Arrancará `pc-agent/phonebox-agent.js` en el puerto `8765` sin instalar paquetes externos y te mostrará la URL local (`http://localhost:8765`) y tu IP de red (`http://192.168.x.x:8765` o Tailscale `http://100.x.y.z:8765`).
2. Opcionalmente puedes proteger el agente definiendo la variable de entorno `PHONEBOX_TOKEN=tu-clave` antes de arrancarlo.
3. En Idea Dock, abre **Ajustes (⚙️)** → despliega **Conexión PC / PhoneBox (Opcional - Futuro)** → activa el interruptor e introduce la URL (por ejemplo `http://localhost:8765` en el mismo PC o `http://100.x.y.z:8765` desde el móvil).
4. Si abres Idea Dock desde **HTTPS** (`github.io`) y apuntas a una IP local **HTTP**, algunos navegadores móviles bloquean el *Mixed Content*: usa Tailscale HTTPS (`tailscale serve`), un túnel HTTPS o abre la web en local (`iniciar-idea-dock.bat` / `http://localhost:8080`).
