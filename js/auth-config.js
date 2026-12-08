/**
 * Configuración pública de bloqueo y bóveda cifrada para GitHub Pages.
 * Deja PUBLIC_LOCK_HASH vacío ('') si no deseas contraseña al abrir la app.
 * PUBLIC_ENCRYPTED_CONFIG está cifrado con AES-256-GCM + PBKDF2 usando tu contraseña,
 * por lo que nadie sin ella puede leer tu URL, token ni calendarios aunque vea el repositorio.
 */
export const PUBLIC_LOCK_SALT = 'ideadock-v1';
export const PUBLIC_LOCK_HASH = '7f29b885363f5b1878fed41b0c9fd65444323a94fbb055118208f9293be0defd';
export const PUBLIC_ENCRYPTED_CONFIG = 'v1.ohZE4Qe11s9Xz3MLWIGZQg==.6doHDmTrX+rkCMtV.Cv4bizumaL9tC6+WiwR9WRn7eS8CLEl0fsGeWPYukibiaN4ssiSk+P+uC7jOYNOEHP/Fh8S+/oqCBxMpl0J9ul+b6DRpLOax1vynf6+LKwQtivzlNnITcUWdUPayBKlnL+BQMJPIaE8rlHNInMeJJAS6/hq+L2ZnBCKrTYTrWz2jolmjK4RX/XldEgl+XtjUaw731te9Mn64OFbrVEFyuWC8avGzlKHzEQHdmrgfuN/NZ0tx0GsyQIntIDxAhpc4Ug==';
