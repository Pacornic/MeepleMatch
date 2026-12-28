# Meeple Match v3 — Vercel
Proyecto inicial: búsqueda BGG, colección propia, filtros y selección aleatoria. Sin token ni datos incluidos.

1. Crear un repositorio privado propio en GitHub con estos archivos.
2. En Vercel: Add New → Project → importar repositorio.
3. Añadir BGG_TOKEN como variable Secret en Production, sin prefijo público.
4. Desplegar y abrir la URL. Buscar Concordia o importar un usuario BGG.

El token solo se usa en /api/bgg.js. No publicar el repositorio con credenciales. La colección se guarda en localStorage del dispositivo; no se sincroniza entre dispositivos. No hay base de datos general, autenticación de usuarios, colecciones de amigos combinadas ni caché persistente del servidor. BGG puede tardar en preparar colecciones (202); el cliente reintenta hasta 8 veces. Las búsquedas muestran los primeros 20 resultados detallados. Filtros se aplican sobre datos cargados; los valores desconocidos no pasan filtros activos. Máximo 100 tarjetas visibles. No probado con credenciales reales ni desplegado. No usar como API pública compartida; revisar términos de BGG antes de habilitar acceso público. El proyecto necesita instalar dependencias durante el despliegue. Para local: npm install; usar Vercel CLI con variables privadas.

## v3.1 — Game Night
Dos modos: búsqueda BGG por nombre y colecciones de asistentes. Las colecciones y valoraciones se guardan localmente; el token permanece en el servidor. La media del grupo usa las notas personales disponibles. No hay catálogo global completo ni sincronización entre dispositivos. No se ha probado con BGG real. Se solicita collection?own=1&stats=1; las notas de juegos no propios pueden no estar disponibles.
