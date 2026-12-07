# HexDisc 1.0

HexDisc es un analizador de espacio en disco para **Linux y Windows de 64 bits**. Elige un archivo o una carpeta y la aplicación detectará su volumen. Después lo recorrerá en solo lectura y mostrará un panal de colores con lo que ocupa cada categoría.

## Descargar e instalar

Descarga el paquete de tu sistema desde **Releases** en GitHub. Las compilaciones de desarrollo también están disponibles como artefactos en **Actions → Build HexDisc**.

| Sistema | Instalador | Versión portátil |
| --- | --- | --- |
| Debian y derivados (`amd64`) | `hexdisc_1.0.0_amd64.deb` | `HexDisc-1.0.0-Linux-x64.AppImage` |
| Windows 10/11 (`x64`) | `HexDisc-1.0.0-Windows-x64-Setup.exe` | `HexDisc-1.0.0-Windows-x64-Portable.exe` |

En Debian, desde la carpeta donde hayas descargado el paquete:

```bash
sudo apt install ./hexdisc_1.0.0_amd64.deb
```

Si ya tienes instalada otra compilación de la versión 1.0.0, añade `--reinstall`.

Para usar el AppImage sin instalar la aplicación:

```bash
chmod +x HexDisc-1.0.0-Linux-x64.AppImage
./HexDisc-1.0.0-Linux-x64.AppImage
```

Si tu distribución no tiene FUSE, puedes ejecutarlo con `--appimage-extract-and-run`. En Windows, abre el instalador o ejecuta directamente el archivo portátil.

## Usar HexDisc

1. Pulsa **Elegir archivo** o **Elegir carpeta**. Se analiza el volumen completo, aunque elijas un único archivo.
2. Consulta el **espacio libre** arriba a la derecha y la distribución por colores al terminar.
3. Pulsa una categoría para ver sus archivos y carpetas más grandes. Puedes cancelar el escaneo en cualquier momento.

Los tamaños se muestran en unidades decimales: **1 GB = 1 000 000 000 bytes**. HexDisc utiliza el espacio asignado en disco, evita contar dos veces los enlaces duros y no sigue enlaces simbólicos ni entra en otros volúmenes. Si encuentra rutas inaccesibles, muestra un resultado parcial. **Sin desglosar** recoge el espacio reservado o que el escaneo no ha podido atribuir.

## Ejecutar o compilar desde el código

Clona el repositorio desde el botón **Code** de GitHub. En la carpeta del proyecto, con Node.js **22.13 o posterior** y npm:

```bash
npm ci
npm test
npm start
```

Para generar los paquetes, ejecuta `npm run make:linux` desde Linux o `npm run make:windows` desde Windows. Los instaladores y ejecutables se guardan en `dist/`.
La compilación de Linux necesita `dpkg-deb` para crear el `.deb`.

```text
src/
  main/            Ventana, selectores nativos y comunicación con la interfaz
  renderer/        HTML, estilos y visualización
  scan/            Escaneo, clasificación y adaptadores de Linux y Windows
assets/
  icons/           Icono de la aplicación en PNG e ICO
  fonts/           Space Grotesk, Geist Sans y Geist Mono con sus licencias
test/              Pruebas del volumen y del escaneo
scripts/           Empaquetado para Debian
.github/workflows/ Compilación y pruebas en Linux y Windows
```
