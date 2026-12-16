# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) uses [Babel](https://babeljs.io/) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type aware lint rules:

- Configure the top-level `parserOptions` property like this:

```js
   parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    project: ['./tsconfig.json', './tsconfig.node.json'],
    tsconfigRootDir: __dirname,
   },
```

- Replace `plugin:@typescript-eslint/recommended` to `plugin:@typescript-eslint/recommended-type-checked` or `plugin:@typescript-eslint/strict-type-checked`
- Optionally add `plugin:@typescript-eslint/stylistic-type-checked`
- Install [eslint-plugin-react](https://github.com/jsx-eslint/eslint-plugin-react) and add `plugin:react/recommended` & `plugin:react/jsx-runtime` to the `extends` list

---

## Guía de captura de documentos (modelo en el servidor)

La guía usa los modelos YOLO de Colombia y Honduras que ya tiene cargados el
backend (`validacion-identidad-api`). El navegador solo abre la cámara, envía
frames reducidos al servidor y captura la foto completa cuando el servidor
confirma que el documento está alineado. El modelo local se conserva para
seguir probando el modelo ligero, pero no se descarga ni se inicializa en el
flujo normal.

### Funcionamiento del motor del servidor

1. El paso del documento no solicita pesos, ONNX Runtime, WASM ni IndexedDB del
   modelo. La carga inicial ya no depende de ese contenido.
2. El cliente crea una sesión de guía con país, tipo de documento, lado y
   tamaño del video. Esa sesión es un token firmado de vida corta; no se guarda
   en memoria del servidor y funciona con los dos workers de Gunicorn.
3. Mientras la persona alinea el documento, el cliente envía una imagen JPEG
   reducida y espera la respuesta antes de enviar la siguiente. Entre análisis
   espera al menos 1,5 segundos. En un teléfono táctil en horizontal se pausa
   sin enviar frames y se reinicia al volver a vertical, para que el modelo no
   reciba el documento girado. El servidor devuelve el objetivo, el contorno, el
   porcentaje de encaje, la instrucción y un token actualizado con el estado de
   estabilidad.
4. El tamaño y la calidad del frame bajan ante latencia alta, respuestas 413 o
   saturación, y se recuperan poco a poco. La vista previa local nunca se
   reduce por la red. Si el enlace es lento, la interfaz lo indica, espera más
   antes del siguiente análisis y sigue esperando una confirmación nueva; no se
   captura con una instrucción vieja.
5. Cuando el servidor autoriza la captura, el cliente toma una única foto a
   resolución completa. Esa misma imagen se envía a
   `POST /python/document/guide/sessions/<id>/capture` y, si el servidor la
   acepta, continúa al OCR sin repetir `/document/detection`.
6. La aceptación de la captura se calcula sobre la foto completa. Si el
   documento se movió entre la vista previa y la captura, el servidor la rechaza
   con un motivo y se vuelve a la guía sin gastar un intento ni llamar al OCR.
7. No hay respaldo automático al modelo local ante un fallo del servidor. El
   respaldo descargaría decenas de MB justo cuando la conexión está fallando.

Endpoints del backend:

- `POST /python/document/guide/sessions`
- `POST /python/document/guide/sessions/<sessionId>/frames` (multipart con
  `image`, `frameId` y `guideToken`)
- `POST /python/document/guide/sessions/<sessionId>/capture` (multipart con
  `image` y `guideToken`)

El token de guía no es el JWT de acceso y no se envía como `Authorization`. El
servidor no persiste los frames de vista previa.

### Motor local conservado (inactivo por defecto)

Todo el código, los archivos ONNX, el runtime WASM, los scripts de copia y la
caché IndexedDB del modelo local siguen en el repositorio. Solo se activan con
`VITE_DOCUMENT_GUIDE_ENGINE=local` y
`VITE_DOCUMENT_LOCAL_MODEL_ENABLED=true` de forma explícita. Esta vía está
pensada para pruebas y para cuando se incorpore el modelo ligero.

Solo en ese modo aplican las secciones de modelo, caché y diagnóstico que
siguen. En el modo normal (`server`), el chunk local ni siquiera se solicita.

#### Modelos

| País | Archivo | Clases | Entrada | Salida |
|---|---|---|---|---|
| Colombia | `colombia-v0.1.onnx` (cuantizado INT8, ~21 MB) | 33 | `1×3×640×640` | `[1,37,8400]` |
| Honduras | `honduras-v0.1.onnx` (cuantizado INT8, ~30 MB) | 18 | `1×3×640×640` | `[1,22,8400]` |

Los archivos se publican directamente con el nombre original del modelo. Los
antiguos `colombia-v0.1-int8.onnx` y `honduras-v0.1-int8.onnx` ya no existen en
el repositorio.

Se sirven desde Hugging Face y el repositorio debe ser **público**:

```text
https://huggingface.co/chuito1503/noaexport-modelos/resolve/main/colombia-v0.1.onnx
https://huggingface.co/chuito1503/noaexport-modelos/resolve/main/honduras-v0.1.onnx
https://huggingface.co/chuito1503/noaexport-modelos/resolve/main/metadata.json
```

Los enlaces `/blob/main/...` no sirven el binario; se usa `/resolve/main/...`.
El `metadata.json` es opcional: si no está publicado, la app usa los labels,
tamaños y hashes de respaldo que coinciden con los ONNX publicados.

### Variables de entorno

```bash
VITE_DOCUMENT_GUIDE_ENABLED=true
VITE_DOCUMENT_GUIDE_ENGINE=server
# Solo para probar el modelo local guardado en el repositorio:
# VITE_DOCUMENT_GUIDE_ENGINE=local
# VITE_DOCUMENT_LOCAL_MODEL_ENABLED=true

# Variables del motor local (ignoradas en el modo server)
VITE_DOCUMENT_GUIDE_SCALE_TOLERANCE=0.12
VITE_DOCUMENT_MODEL_BASE_URL=https://huggingface.co/chuito1503/noaexport-modelos/resolve/main
VITE_DOCUMENT_MODEL_PRECISION=fp32
VITE_DOCUMENT_MODEL_VERIFY_HASH=true
VITE_DOCUMENT_MODEL_VERIFY_CACHED_HASH=false
```

- `VITE_DOCUMENT_GUIDE_ENABLED`: activa la guía. También se puede forzar con
  `?guia=1` o desactivar con `?guia=0`.
- `VITE_DOCUMENT_GUIDE_ENGINE`: `server` por defecto; `local` solo si también
  se activa `VITE_DOCUMENT_LOCAL_MODEL_ENABLED=true`. No hay cambio automático
  de motor.
- `VITE_DOCUMENT_GUIDE_SCALE_TOLERANCE`: tolerancia de tamaño entre el documento
  y el recuadro, como fracción entre `0.01` y `0.5` (por defecto `0.12`, es
  decir ±12 %). Un valor mayor que `1` se interpreta como porcentaje
  (`15` = 15 %). Dentro de la tolerancia el recuadro se ilumina en verde.
- `VITE_DOCUMENT_MODEL_BASE_URL`: base de los ONNX y del `metadata.json`.
- `VITE_DOCUMENT_MODEL_PRECISION`: `fp32` (default) o `int8`. Hoy el repositorio
  publica un único build cuantizado bajo los nombres originales, así que ambas
  opciones resuelven al mismo archivo (`colombia-v0.1.onnx` / `honduras-v0.1.onnx`).
  La variable queda para cuando se publiquen variantes separadas.
- `VITE_DOCUMENT_MODEL_VERIFY_HASH`: valida el SHA-256 del modelo contra el
  manifiesto o contra los hashes de respaldo. Desactívalo solo si cambias de
  modelo/CDN y actualizas los hashes.
- `VITE_DOCUMENT_MODEL_VERIFY_CACHED_HASH`: si es `true`, vuelve a calcular el
  SHA-256 del modelo guardado en cada carga. Por defecto es `false`: se confía
  en el registro que se validó al descargarlo y solo se comprueba el tamaño,
  para que una recarga no gaste tiempo ni memoria en el modelo completo.
  Actívalo solo para diagnosticar posibles corrupciones de almacenamiento.

### Funcionamiento del motor local

Estos pasos solo ocurren con el motor local activado explícitamente:

1. El modelo se descarga e inicializa en segundo plano al iniciar la
   validación, sin mostrar progreso. La primera descarga pesa ~21 MB
   (Colombia) o ~30 MB (Honduras).
2. La barra de carga aparece únicamente al llegar al paso del documento y solo
   si el modelo todavía no está listo; si ya se descargó, la cámara guiada
   arranca de inmediato. La sesión ONNX se reutiliza entre el anverso y el
   reverso.
3. Con la guía habilitada la captura guiada es obligatoria: no se muestra el
   consentimiento ni se ofrece subir una imagen.
4. La cámara muestra solo el video con los recuadros de detección y las
   instrucciones para centrar, iluminar, voltear o acercar el documento. No se
   muestran checklist de campos ni datos leídos del documento. El recuadro guía
   compara los bordes del documento con los suyos: indica el porcentaje que
   ocupa (`Acerca · N%` / `Aleja · N%`) y se ilumina en verde cuando el tamaño
   entra en `VITE_DOCUMENT_GUIDE_SCALE_TOLERANCE`.
5. La captura se dispara automáticamente, en segundo plano, en cuanto el
   documento está estable y alineado al recuadro (tamaño y encuadre correctos).
   No se espera a que el modelo reconozca todos los campos: esos datos los lee y
   valida el backend. No hay botón manual en el proceso real.
6. La imagen capturada sigue el flujo existente de OCR, detección y validación,
   pero no se muestra en pantalla.
7. Los datos de OCR/MRZ se guardan para la validación, pero no se muestran ni se
   editan en el paso del documento.
8. Si el modelo, el CDN o la cámara fallan, se bloquea el paso con un mensaje y
   la opción de reintentar; no hay captura alternativa.
9. El modelo se ejecuta en un Web Worker con `onnxruntime-web` (WebGPU si está
   disponible; si no, WASM) y se guarda para las siguientes validaciones.

### Almacenamiento del modelo (caché entre recargas)

El ONNX se guarda en **IndexedDB** (`noa-document-models`, object store
`models`) como `Blob`, con una clave que incluye país, archivo y SHA-256
esperado:

```text
model:COL:colombia-v0.1.onnx:<sha256>
```

- Funciona con la app servida por **HTTP o HTTPS** (Cache Storage solo existe en
  contextos seguros, por eso era la causa de que se volviera a descargar).
- En la primera descarga se valida tamaño y SHA-256; al leer de caché solo se
  comprueba el registro (sin recalcular el hash), salvo que
  `VITE_DOCUMENT_MODEL_VERIFY_CACHED_HASH=true`.
- Se lee como `Blob` y se envía al worker sin copiarlo en el hilo principal.
- Al guardar un modelo nuevo del mismo país se elimina el anterior. Si cambias
  de modelo, actualiza el nombre del archivo o el hash de respaldo.
- Si el CDN reemplaza el contenido de un archivo **manteniendo el mismo nombre**,
  hay que actualizar `FALLBACK_MODEL_SHA256` y `FALLBACK_MODEL_BYTES` en
  `document-model.config.ts`; si no coinciden, la app rechaza la descarga y no
  guarda nada (el error indica el tamaño esperado y el recibido).
- Si borras la copia guardada con la página abierta, la sesión activa sigue
  usando el modelo en memoria. Recarga la página para que se descargue y se
  guarde de nuevo.
- Se migran automáticamente las entradas de la caché antigua
  (`document-models-v1`) para no volver a descargar a quien ya lo tenía.
- Si IndexedDB no está disponible o la cuota está llena, la detección sigue
  funcionando en memoria y la UI avisa de que se descargará de nuevo.
- Se solicita almacenamiento persistente (`navigator.storage.persist()`) para
  reducir el riesgo de que el navegador desaloje el modelo.

Para inspeccionar o borrar la copia: DevTools → Application → IndexedDB →
`noa-document-models`. La página `/#/test/documento-vision` muestra el origen de
la carga, el backend y el espacio usado, y permite borrar el modelo guardado.

Ruta de diagnóstico sin backend: `/#/test/documento-vision` (permite elegir país,
documento y lado, y probar cámara, modelo y detecciones). Esta página conserva el
checklist de campos, el botón de captura manual y la galería de capturas.

Lector de etiquetas con recortes: `/#/test/lector` (selecciona Colombia/Honduras,
dibuja todas las cajas con su nombre y confianza, y genera recortes descargables
de cada etiqueta).

### Desarrollo

```bash
npm install
npm run dev
```

`predev`/`prebuild` copian a `public/ort/` el binario `.wasm` de
`onnxruntime-web` y su factory como `ort-wasm-simd-threaded.jsep.js` (no `.mjs`).
Esto conserva el motor local funcional, pero en el modo `server` esos archivos
no se solicitan. No se versionan los ONNX en el frontend.

### Despliegue y MIME

El factory de ONNX Runtime se publica con extensión `.js` porque nginx (y por
tanto BunkerWeb, que está construido sobre nginx) no mapea `.mjs` en su
`mime.types`: sin esa extensión el archivo se entrega como
`application/octet-stream` y el navegador rechaza el module script con
`Failed to load module script`.

- La app solicita `/<base>/ort/ort-wasm-simd-threaded.jsep.js` y
  `/<base>/ort/ort-wasm-simd-threaded.jsep.wasm`.
- Despliega siempre un `dist/` generado con `npm run build` (incluye el
  `prebuild`) o con el `dockerfile`; no reutilices un `dist/` antiguo.
- Si necesitas desbloquear un servidor nginx/BunkerWeb sin desplegar el build
  nuevo, añade `types { application/javascript mjs; }` a su configuración
  (BunkerWeb: `/etc/bunkerweb/configs/http/*.conf`) y verifica con
  `curl -sI .../ort/ort-wasm-simd-threaded.jsep.mjs`.
