# Órbita Py

**Órbita Py** es un juego web educativo para aprender Python pilotando una
nave espacial. Escribes código Python en el editor, lo ejecutas y la nave
avanza, gira, dispara, mina mineral y construye: cada nivel es un desafío
resuelto con código. Hay 30 niveles repartidos en cinco capítulos uniformes
(6/6/6/6/6), con plantillas, pistas y soluciones oficiales. La progresión
es: secuencias → bucles `for` → `while` con sensores → `if` con disparos →
funciones → misión final → listas y dicts → funciones → repaso final →
estructuras anidadas y cartas estelares.

No necesita instalación: HTML, CSS y JavaScript planos, sin build ni
dependencias.

## Cómo ejecutarlo

- **Opción A:** abre `index.html` directamente en el navegador.
- **Opción B (recomendada):** sirve la carpeta con un servidor local:

  ```bash
  python -m http.server 8000
  ```

  y visita <http://localhost:8000>.

## Cómo correr los tests

Requiere Node.js (sin `npm install`, son scripts planos):

```bash
node test/solucion_test.js   # 212 pruebas: intérprete, niveles y mecánica
node test/ui_test.js         # 86 pruebas de humo de la interfaz
```

Cada suite imprime el resultado y sale con código 1 si algo falla.

## Arquitectura

Tres scripts planos que `index.html` carga en este orden (sin módulos ES):

1. `js/interprete.js` — intérprete propio de Python (tokenizer, parser y
   evaluador). Sus errores son mensajes en español con número de línea.
2. `js/juego.js` — la simulación: `Simulacion`, la API del juego en español
   (`avanza()`, `gira_izquierda()`, `gira_derecha()`, `hay_roca()`,
   `hay_estrella()`, `hay_meta()`, `disparar()`, `dirigimiento()`,
   `posicion()`, `minar()`, `construir()`, `hablar()`, `tipo()`), los 30
   niveles (`NIVELES`) con plantilla, pista y solución, más `obra` y
   `requisito` por nivel.
3. `js/app.js` — la interfaz: editor, canvas, animación, panel de ayuda con
   buscador, autocompletado, HUD de mineral, modal «Misiones» con medallas y
   estrellas, tutorial de arranque, borradores por nivel y progreso en
   `localStorage`.

`js/app.js` usa los globals de los otros dos. Los dos primeros llevan una
guarda `typeof module !== 'undefined'` para poder cargarse también con
`require` desde los tests headless: no toques esa guarda.

## Python soportado

El intérprete cubre un subconjunto didáctico de Python 3:

- Secuencias de órdenes, variables y aritmética.
- Comparaciones y condicionales `if / elif / else`.
- Bucles `for` y `while`, con `break` y `continue`.
- Funciones: `def`, parámetros, `return` y `global`.
- Listas y dicts: índices negativos, `len()`, `in` / `not in`, asignación
  por índice, literales y operadores compuestos (`+= -= *= /=`).
- `print` y conversiones `int() / float() / str()`.
- `lista.append(x)` (único método con punto admitido; modifica la lista en
  sitio y devuelve `None`).
- f-strings `f"…{expr}…"` (las llaves dobladas `{{`/`}}` NO se admiten:
  dan un error didáctico en español, no un error de dict).
- Comparaciones encadenadas (`1 < x < 10`), con la semántica de Python.

## Python NO soportado

- Métodos de lista/dict distintos de `.append()` (`.get()`, …)
- `input()`
- `import`

## Anti-trampas

- La victoria solo se evalúa cuando el código termina de ejecutarse
  (`sim.finalizar()`): pasar por encima de la meta sin terminar allí NO
  gana; hay que acabar la nave en la meta.
- Los niveles con `requisito` exigen meta + requisito (construir la obra,
  conseguir recursos o recoger estrellas); si la nave está en la meta y
  falta el requisito, se imprime «Objetivo incompleto: …» una sola vez.
  Los niveles 1 («Primer vuelo») y 5 («Constructor de funciones») exigen
  recoger sus estrellas (2 y 5) para poder ganar.
- Los niveles que enseñan un resultado calculado (el contador de mineral,
  los tipos de datos, la distancia exacta, los totales del inventario…)
  llevan `salidaEspera`: la victoria exige además que el programa muestre
  el informe esperado. Si la nave atraca y el requisito se cumple pero el
  informe falta, la UI muestra «Falta el informe» con las líneas que
  faltan.
- Los niveles 13, 14, 15 y 30 llevan además `salidaFinal`: el cierre final
  del programa es obligatorio y su subcadena debe aparecer en la ÚLTIMA
  línea registrada («Registro de mineral» en el nivel 13, «Mineral recogido»
  en el 14, «hierro: 2 unidades» en el 15 y «Carta maestra sellada» en el
  30). Si se imprime cualquier otra línea después del cierre, la victoria no
  se activa. Diferencia con `salidaEspera`: allí basta que cualquier línea
  registrada contenga la subcadena; con `salidaFinal` solo vale la última
  línea. El overlay «Falta el informe» también lista el cierre que falte.
- Nota honesta: al ser un juego 100 % client-side, las soluciones son
  visibles en el fuente (`js/juego.js`). Por eso existe un botón didáctico
  «ver solución» que carga la solución oficial en el editor para estudiarla,
  y un modo debug de sesión (`#btn-debug`) que desbloquea todos los niveles
  sin persistirse. El progreso (progreso, medallas, estrellas, errores y
  borradores) vive en `localStorage`.

## Estructura

```
index.html   página del juego
css/         estilos
js/          interprete.js · juego.js · app.js
test/        suites de Node
```
