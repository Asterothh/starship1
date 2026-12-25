/* ============================================================
   Simulación del juego y API que el código Python controla
   La nave tiene rumbo: 0=derecha, 1=abajo, 2=izquierda, 3=arriba
   ============================================================ */
'use strict';

const DIRS = [
  { dx: 1, dy: 0 },   // derecha
  { dx: 0, dy: 1 },   // abajo
  { dx: -1, dy: 0 },  // izquierda
  { dx: 0, dy: -1 },  // arriba
];
const NOMBRES_DIR = ['derecha', 'abajo', 'izquierda', 'arriba'];

/* Nombre del tipo de un valor como Python: int, float, str, bool, list,
   dict, NoneType… (los diccionarios del intérprete se detectan por esDic) */
function nombreTipoPy(v) {
  if (v === null || v === undefined) return 'NoneType';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (typeof v === 'string') return 'str';
  if (Array.isArray(v)) return 'list';
  if (v.esDic) return 'dict';
  if (v.esFuncion || v.nativo) return 'function';
  return 'objeto';
}

class PyJuegoError extends Error {
  constructor(mensaje, linea) {
    super(mensaje);
    this.name = 'PyJuegoError';
    this.linea = linea || null;
    this.esPy = true;
  }
}

class Simulacion {
  constructor(def) {
    this.ancho = def.ancho || 16;
    this.alto = def.alto || 12;
    this.nave = { x: def.nave.x, y: def.nave.y, dir: def.nave.dir };
    this.rocas = new Set(def.rocas.map(([x, y]) => `${x},${y}`));
    this.estrellas = new Set(def.estrellas.map(([x, y]) => `${x},${y}`));
    this.meta = { x: def.meta.x, y: def.meta.y };
    this.ticks = [];          // acciones para animar
    this.estrellasRecogidas = 0;
    this.choco = false;
    this.recursos = 0;
    this.construido = false;
    this.obra = def.obra ? { x: def.obra.x, y: def.obra.y, coste: def.obra.coste } : null;
    this.requisito = def.requisito || null;
    this.victoria = false;
    this.avisoIncompleto = false;
    this.alImprimir = null;
    /* Informe esperado (opcional): lista de subcadenas que el programa del
       jugador deberá haber impreso durante la ejecución para que la victoria
       cuente. Todo lo que se imprime (print, hablar, tipo y los mensajes del
       propio juego) queda registrado en salida mediante el envoltorio de
       registrarAPI. */
    this.salida = [];
    this.salidaEspera = def.salidaEspera || null;
    /* Optional FINAL report: list of substrings the player's program must have
       printed on its LAST registered output line for the victory to count
       (unlike salidaEspera, which accepts any line). Used to check that the
       lesson's closing report is really the last thing announced. */
    this.salidaFinal = def.salidaFinal || null;
  }

  clave(x, y) { return `${x},${y}`; }

  dentro(x, y) {
    return x >= 0 && y >= 0 && x < this.ancho && y < this.alto;
  }

  esRoca(x, y) {
    return !this.dentro(x, y) || this.rocas.has(this.clave(x, y));
  }

  hayEstrella(x, y) {
    return this.estrellas.has(this.clave(x, y));
  }

  celdaFrente() {
    const d = DIRS[this.nave.dir];
    return { x: this.nave.x + d.dx, y: this.nave.y + d.dy };
  }

  /* --- acciones que graban ticks para la animación --- */

  avanza(linea) {
    const f = this.celdaFrente();
    const desde = { x: this.nave.x, y: this.nave.y };
    if (this.rocas.has(this.clave(f.x, f.y))) {
      this.choco = true;
      this.ticks.push({ tipo: 'choque', desde, celda: f, dir: this.nave.dir });
      throw new PyJuegoError('La nave chocó con una roca. Usa disparar() o esquívala.', linea);
    }
    if (!this.dentro(f.x, f.y)) {
      this.choco = true;
      this.ticks.push({ tipo: 'choque', desde, celda: f, dir: this.nave.dir, fuera: true });
      throw new PyJuegoError('La nave salió del mapa. ¡Cuidado con los bordes!', linea);
    }
    this.nave.x = f.x;
    this.nave.y = f.y;
    let recogio = null;
    if (this.estrellas.has(this.clave(f.x, f.y))) {
      this.estrellas.delete(this.clave(f.x, f.y));
      this.estrellasRecogidas++;
      recogio = { x: f.x, y: f.y };
    }
    this.ticks.push({ tipo: 'mover', desde, hasta: { x: f.x, y: f.y }, dir: this.nave.dir, recogio });
    this.comprobarVictoria();
  }

  gira(sentido, linea) {
    const desde = this.nave.dir;
    this.nave.dir = (this.nave.dir + sentido + 4) % 4;
    this.ticks.push({ tipo: 'girar', desde, hasta: this.nave.dir });
  }

  dispara(linea) {
    const f = this.celdaFrente();
    const impacto = this.rocas.has(this.clave(f.x, f.y));
    if (impacto) this.rocas.delete(this.clave(f.x, f.y));
    this.ticks.push({
      tipo: 'disparo',
      desde: { x: this.nave.x, y: this.nave.y },
      celda: f,
      dir: this.nave.dir,
      impacto,
    });
    return impacto;
  }

  /* --- victoria y nuevas mecánicas (Capítulo 2: Ingenieros) --- */

  enMeta() {
    return this.nave.x === this.meta.x && this.nave.y === this.meta.y;
  }

  requisitoCumplido() {
    if (!this.requisito) return true;
    if (this.requisito.construido && !this.construido) return false;
    if (this.requisito.recursos !== undefined && this.recursos < this.requisito.recursos) return false;
    if (this.requisito.estrellasRecogidas !== undefined && this.estrellasRecogidas < this.requisito.estrellasRecogidas) return false;
    return true;
  }

  requisitoPendiente() {
    if (!this.requisito) return '';
    const partes = [];
    if (this.requisito.construido && !this.construido) partes.push('construye la obra');
    if (this.requisito.recursos !== undefined && this.recursos < this.requisito.recursos) {
      partes.push(`consigue ${this.requisito.recursos - this.recursos} recurso(s) más`);
    }
    if (this.requisito.estrellasRecogidas !== undefined && this.estrellasRecogidas < this.requisito.estrellasRecogidas) {
      partes.push(`recoge ${this.requisito.estrellasRecogidas - this.estrellasRecogidas} estrella(s) más`);
    }
    return partes.join(' y ');
  }

  /* Registra una línea de la salida del programa (lo llama el envoltorio que
     registrarAPI pone sobre interp.alImprimir, así cualquier print, hablar,
     tipo o mensaje del juego queda anotado para la mecánica salidaEspera). */
  registrarSalida(linea) {
    this.salida.push(linea);
  }

  /* Líneas esperadas que el programa aún NO ha mostrado: una línea esperada se
     da por cumplida cuando aparece como subcadena en cualquier línea registrada
     (basta con contenerla, no hace falta que sea la línea entera). Si el nivel
     no trae salidaEspera devuelve [] (no se espera ningún informe). */
  salidaPendiente() {
    if (!this.salidaEspera) return [];
    return this.salidaEspera.filter((esperada) =>
      !this.salida.some((linea) => linea.includes(esperada)));
  }

  /* Subcadenas del informe FINAL (salidaFinal) que aún NO aparecen en la
     ÚLTIMA línea registrada: cada una debe contenerse en esa última línea
     (basta contenerla, no hace falta que sea la línea entera). Sin líneas
     registradas falta todo el informe. Si el nivel no trae salidaFinal
     devuelve [] (no se espera cierre final): el comportamiento del nivel
     no cambia en absoluto. */
  salidaFinalPendiente() {
    if (!this.salidaFinal) return [];
    if (this.salida.length === 0) return this.salidaFinal.slice();
    const ultima = this.salida[this.salida.length - 1];
    return this.salidaFinal.filter((esperada) => !ultima.includes(esperada));
  }

  /* Durante la ejecución NUNCA se marca victoria (la nave puede pasar por
     encima de la meta sin ganar): solo se avisa una sola vez si la nave está
     en la meta y falta el requisito del nivel. La victoria real se evalúa en
     finalizar(), cuando el código del jugador termina de ejecutarse. */
  comprobarVictoria() {
    if (!this.enMeta()) return;
    if (!this.requisitoCumplido() && !this.avisoIncompleto && this.alImprimir) {
      this.avisoIncompleto = true;
      this.alImprimir('Objetivo incompleto: ' + this.requisitoPendiente());
    }
  }

  /* Victory is evaluated ONLY when the player's code has finished running:
     passing over the meta mid-run does not win; the ship must END on the
     meta (plus the level requirement) AND the program must have shown the
     expected report (salidaEspera on any line, plus salidaFinal on the LAST
     line when the level has one), so the lesson's result was really
     computed and announced. */
  finalizar() {
    this.victoria = this.enMeta() && this.requisitoCumplido() &&
      this.salidaPendiente().length === 0 && this.salidaFinalPendiente().length === 0;
  }

  /* minar(): recolecta la estrella de la celda delante sin mover la nave.
     Suma recursos y devuelve su posición [x, y] como posicion(). */
  minar(linea) {
    const f = this.celdaFrente();
    if (!this.hayEstrella(f.x, f.y)) {
      throw new PyJuegoError('No hay nada que minar delante', linea);
    }
    this.estrellas.delete(this.clave(f.x, f.y));
    this.recursos++;
    this.estrellasRecogidas++;
    // Tick propio (no «mover»): la nave NO se mueve, solo extrae la estrella.
    // La UI suma vis.recursos aquí y no en los ticks «mover» con recogio.
    this.ticks.push({
      tipo: 'minar',
      desde: { x: this.nave.x, y: this.nave.y },
      celda: { x: f.x, y: f.y },
      dir: this.nave.dir,
    });
    this.comprobarVictoria();
    return [f.x, f.y];
  }

  /* construir(): construye la obra del nivel si la nave está encima
     y hay recursos suficientes. Descuenta el coste de recursos. */
  construir(linea) {
    if (!this.obra) {
      throw new PyJuegoError('Aquí no hay ninguna obra que construir', linea);
    }
    if (this.nave.x !== this.obra.x || this.nave.y !== this.obra.y) {
      throw new PyJuegoError('La nave no está sobre la obra. Aparca encima para construirla.', linea);
    }
    if (this.construido) {
      throw new PyJuegoError('La obra ya está construida', linea);
    }
    if (this.recursos < this.obra.coste) {
      throw new PyJuegoError(`Faltan recursos: tienes ${this.recursos}, la obra cuesta ${this.obra.coste}. Mina estrellas con minar()`, linea);
    }
    this.recursos -= this.obra.coste;
    this.construido = true;
    this.ticks.push({ tipo: 'construir', celda: { x: this.obra.x, y: this.obra.y } });
    if (this.alImprimir) this.alImprimir('¡Obra construida!');
    this.comprobarVictoria();
  }
}

/* Registra en el intérprete las funciones que usa el código del jugador */
function registrarAPI(interp, sim) {
  /* Envuelve el manejador de salida del intérprete para que TODO lo que se
     imprima (print, hablar, tipo y los mensajes del propio juego) quede
     registrado en sim.salida, que es lo que consulta salidaPendiente() para
     la mecánica salidaEspera. Se captura primero el manejador anterior (en
     js/app.js y en los tests headless se asigna interp.alImprimir ANTES de
     llamar a registrarAPI) y sigue recibiendo cada línea, así la consola y la
     captura de los tests no se pierden. */
  const anterior = interp.alImprimir;
  interp.alImprimir = (t) => {
    sim.registrarSalida(t);
    if (anterior) anterior(t);
  };
  sim.alImprimir = (t) => interp.alImprimir(t);
  interp.registrar('avanza', (args, linea) => { sim.avanza(linea); return null; });
  interp.registrar('gira_derecha', (args, linea) => { sim.gira(1, linea); return null; });
  interp.registrar('gira_izquierda', (args, linea) => { sim.gira(3, linea); return null; });
  interp.registrar('hay_roca', () => {
    const f = sim.celdaFrente();
    return sim.esRoca(f.x, f.y);
  });
  interp.registrar('hay_estrella', () => {
    const f = sim.celdaFrente();
    return sim.hayEstrella(f.x, f.y);
  });
  interp.registrar('hay_meta', () => {
    const f = sim.celdaFrente();
    return f.x === sim.meta.x && f.y === sim.meta.y;
  });
  interp.registrar('disparar', (args, linea) => sim.dispara(linea));
  interp.registrar('dirigimiento', () => NOMBRES_DIR[sim.nave.dir]);
  interp.registrar('posicion', () => [sim.nave.x, sim.nave.y]);
  interp.registrar('minar', (args, linea) => sim.minar(linea));
  interp.registrar('construir', (args, linea) => { sim.construir(linea); return null; });
  interp.registrar('hablar', (args, linea) => {
    if (args.length !== 1 || typeof args[0] !== 'string') {
      throw new PyJuegoError('hablar() necesita un texto entre comillas, p.ej. hablar("¡Hola!")', linea);
    }
    if (sim.alImprimir) sim.alImprimir('Estela-1: ' + args[0]);
    return null;
  });
  interp.registrar('tipo', (args, linea) => {
    if (args.length !== 1) {
      throw new PyJuegoError('tipo() necesita exactamente un valor, p.ej. tipo(3)', linea);
    }
    if (sim.alImprimir) sim.alImprimir('tipo: ' + nombreTipoPy(args[0]));
    return null;
  });
}

const NIVELES = [
  {
    id: 1,
    nombre: 'Primer vuelo',
    concepto: 'Secuencias: código línea a línea',
    objetivo: 'Lleva la nave hasta el anillo de la base. Recoge las estrellas de paso.',
    pista: 'La nave empieza mirando a la derecha y la base está 8 celdas más adelante. Cada vez que llamas a avanza() recorre una celda. ¡Escribe avanza() ocho veces!',
    plantilla: `# ¡Bienvenido, piloto! Tú eres el cerebro de la nave Estela-1.
#
#   avanza()          -> avanza una celda hacia donde miras
#   gira_derecha()    -> gira 90° a la derecha
#   gira_izquierda()  -> gira 90° a la izquierda
#
# La nave ya tiene dos pasos escritos. Completa el código
# para llegar al anillo de la base.

avanza()
avanza()

`,
    solucion: `avanza()
avanza()
avanza()
avanza()
avanza()
avanza()
avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 9, y: 6 },
      rocas: [],
      estrellas: [[4, 6], [7, 6]],
    },
    requisito: { estrellasRecogidas: 2 },
  },
  {
    id: 2,
    nombre: 'El desvío',
    concepto: 'Bucles: for ... in range(...)',
    objetivo: 'Rodea el muro de rocas y llega a la base usando bucles for.',
    pista: 'Con for i in range(8): avanza() das 8 pasos sin repetir la línea. Ruta: 8 pasos a la derecha, gira a la derecha, 8 pasos abajo, gira a la izquierda, 4 pasos a la derecha.',
    plantilla: `# El pasillo es muy largo y escribir avanza() una y
# otra vez es aburrido y propenso a errores.
#
#   for i in range(5):     <- repite el bloque 5 veces
#       avanza()
#
# Rodea el muro de rocas y llega a la base.

for i in range(3):
    avanza()

`,
    solucion: `for i in range(8):
    avanza()
gira_derecha()
for i in range(8):
    avanza()
gira_izquierda()
for i in range(4):
    avanza()
`,
    nivel: {
      nave: { x: 1, y: 1, dir: 0 },
      meta: { x: 13, y: 9 },
      rocas: [[10, 1], [10, 2], [10, 3], [10, 4], [10, 5], [10, 6], [10, 7]],
      estrellas: [[5, 1], [9, 5], [12, 9]],
    },
  },
  {
    id: 3,
    nombre: 'Piloto automático',
    concepto: 'Bucles while y sensores',
    objetivo: 'Usa un bucle while con el sensor hay_meta() para acercarte a la base.',
    pista: 'while not hay_meta(): avanza() mueve la nave hasta que la base esté justo delante. Como el bucle para "mirando" la base, falta un último avanza() fuera del bucle.',
    plantilla: `# ¿Y si la nave decidiera sola cuándo parar?
#
# Sensores (miran la celda que tienes delante):
#   hay_roca()  -> ¿hay una roca delante?
#   hay_estrella()  -> ¿hay una estrella delante?
#   hay_meta()  -> ¿está la base delante?
#
# Estructura:
#   while not hay_meta():
#       avanza()
#
# Ojo: cuando el bucle pare, ¿dónde estará la nave?

`,
    solucion: `while not hay_meta():
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 13, y: 6 },
      rocas: [],
      estrellas: [[5, 6], [9, 6]],
    },
  },
  {
    id: 4,
    nombre: 'Campo de asteroides',
    concepto: 'Condicionales if + disparar()',
    objetivo: 'Destruye los asteroides del pasillo y llega a la base.',
    pista: 'Dentro del bucle, pregunta al sensor: if hay_roca(): disparar(). Y recuerda el último paso cuando la base esté delante.',
    plantilla: `# Los asteroides bloquean el pasillo... pero hay_roca()
# te avisa y disparar() los destruye.
#
# Combina todo lo aprendido:
#
#   while not hay_meta():
#       if ...:
#           disparar()
#       avanza()
#
# ¿Y cuando la base esté justo delante? ¿Falta algo?

`,
    solucion: `while not hay_meta():
    if hay_roca():
        disparar()
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 14, y: 6 },
      rocas: [[6, 6], [9, 6], [12, 6]],
      estrellas: [[3, 6], [7, 6], [11, 6]],
    },
  },
  {
    id: 5,
    nombre: 'Constructor de funciones',
    concepto: 'Funciones: def',
    objetivo: 'Crea una función para avanzar varias veces y haz el viaje completo recogiendo las 5 estrellas.',
    pista: 'def avanza_varias(n): con un for i in range(n): avanza() dentro. Después llámala: avanza_varias(7), gira_derecha(), avanza_varias(6), gira_izquierda(), avanza_varias(4).',
    plantilla: `# Los viajes espaciales se repiten: en vez de copiar
# líneas, crea tus propios comandos con def.
#
#   def avanza_varias(n):
#       for i in range(n):
#           avanza()
#
# Luego la usas como cualquier orden:
#   avanza_varias(3)
#
# Recoge las 5 estrellas y llega a la base.

`,
    solucion: `def avanza_varias(n):
    for i in range(n):
        avanza()

avanza_varias(7)
gira_derecha()
avanza_varias(6)
gira_izquierda()
avanza_varias(4)
`,
    nivel: {
      nave: { x: 1, y: 2, dir: 0 },
      meta: { x: 12, y: 8 },
      rocas: [[11, 2], [3, 6], [13, 4]],
      estrellas: [[4, 2], [6, 2], [8, 2], [8, 5], [8, 8]],
    },
    requisito: { estrellasRecogidas: 5 },
  },
  {
    id: 6,
    nombre: 'Misión final',
    concepto: 'Todo mezclado: funciones + bucles + if',
    objetivo: 'Cruza el muro de rocas, supera el asteroida traidor y llega a la base.',
    pista: 'Crea una función avanza_seguro(n) que en cada paso haga if hay_roca(): disparar() antes de avanza(). Ruta: avanza_seguro(5), gira_izquierda(), avanza_seguro(8), gira_derecha(), avanza_seguro(8).',
    plantilla: `# MISIÓN FINAL: un muro de rocas parte el mapa por la
# mitad y hay un asteroida suelto en la ruta de arriba.
#
# Usa TODO lo aprendido:
#   - una función que avance "seguro" (disparando si hace falta)
#   - bucles for y range() para contar los pasos
#   - girar para cambiar de rumbo
#
# Rumbos: empiezas mirando a la DERECHA.

`,
    solucion: `def avanza_seguro(n):
    for i in range(n):
        if hay_roca():
            disparar()
        avanza()

avanza_seguro(5)
gira_izquierda()
avanza_seguro(8)
gira_derecha()
avanza_seguro(8)
`,
    nivel: {
      nave: { x: 1, y: 10, dir: 0 },
      meta: { x: 14, y: 2 },
      rocas: [
        [7, 4], [7, 5], [7, 6], [7, 7], [7, 8], [7, 9], [7, 10], [7, 11],
        [4, 7], [10, 6], [12, 9], [5, 2], [10, 2],
      ],
      estrellas: [[3, 10], [7, 2], [11, 4], [13, 7], [9, 9]],
    },
  },
  {
    id: 7,
    nombre: 'La cuenta de mineral',
    concepto: 'Variables: contar con un contador',
    objetivo: 'Cuenta cuántas estrellas hay en el pasillo guardando el número en una variable y llega a la base.',
    pista: 'Crea un contador antes del bucle (mineral = 0), súmale 1 cada vez que hay_estrella() y avanza. Al final, imprímelo con print().',
    plantilla: `# Las variables guardan valores y puedes
# ir modificándolos. El patrón «contador»
# es básico de la ingeniería:
#
#   mineral = 0
#   for i in range(9):
#       if hay_estrella():
#           mineral = mineral + 1
#       avanza()
#
# Cuenta las estrellas del pasillo y llega a la base.

mineral = 0
for i in range(9):
    if hay_estrella():
        pass
    avanza()

`,
    solucion: `mineral = 0
for i in range(9):
    if hay_estrella():
        mineral = mineral + 1
    avanza()
print("mineral:", mineral)
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 10, y: 3 },
      rocas: [[4, 6], [8, 1]],
      estrellas: [[3, 3], [5, 3], [7, 3]],
    },
    requisito: { estrellasRecogidas: 3 },
    salidaEspera: ['mineral: 3'],
    teoria: {
      titulo: 'Variables y contadores',
      texto: 'Una variable es una caja con nombre que guarda un valor. El patrón contador (empezar en 0 y sumar 1 en cada repetición) sirve para contar cosas: estrellas, pasos, enemigos… Al final puedes usar el número con print() o en cálculos.',
      ejemplo: `mineral = 0
for i in range(5):
    mineral = mineral + 1
print("mineral:", mineral)`,
    },
  },
  {
    id: 8,
    nombre: 'Tipos a bordo',
    concepto: 'Tipos: str, bool, int y función tipo()',
    objetivo: 'Programa la nave con datos de distintos tipos y comprueba cada uno con tipo().',
    pista: 'Guarda un texto en nombre, True en escudo y 42 en energia. Habla con hablar(nombre) y pregunta tipo(nombre), tipo(escudo), tipo(energia) y tipo(posicion()).',
    plantilla: `# Los datos tienen TIPO: un texto (str),
# un booleano (True/False), un número entero
# (int)… La función tipo() te dice cuál es:
#
#   tipo("hola")   -> str
#   tipo(True)     -> bool
#   tipo(3)        -> int
#
# Crea variables de cada tipo, salúdalas con
# hablar() y comprueba su tipo con tipo().

nombre = "Nova"
escudo = True
energia = 42

hablar(nombre)
tipo(nombre)

`,
    solucion: `nombre = "Nova"
escudo = True
energia = 42
hablar(nombre)
tipo(nombre)
tipo(escudo)
tipo(energia)
tipo(posicion())
for i in range(8):
    avanza()
`,
    nivel: {
      nave: { x: 1, y: 2, dir: 0 },
      meta: { x: 9, y: 2 },
      rocas: [[4, 5], [10, 6]],
      estrellas: [[5, 2], [7, 2]],
    },
    salidaEspera: ['tipo: bool', 'tipo: int', 'tipo: list'],
    teoria: {
      titulo: 'Los tipos de datos',
      texto: 'Cada dato tiene un tipo: str es un texto entre comillas, bool solo puede ser True o False, int es un entero y list una lista. La función tipo(x) te devuelve el nombre del tipo, muy útil para depurar: ¿tu variable guarda lo que crees que guarda?',
      ejemplo: `nombre = "Nova"
vida = 3
activado = True
print(nombre, vida, activado)`,
    },
  },
  {
    id: 9,
    nombre: 'Distancia exacta',
    concepto: 'Aritmética: operar con listas y números',
    objetivo: 'Calcula cuántas celdas faltan para la base y recorre exactamente esa distancia.',
    pista: 'p = posicion() devuelve [x, y]. Con faltan = 11 - p[0] calculas la distancia; buclea mientras faltan > 1 recalculando, y da un último avanza(). str(faltan) convierte el número a texto para hablar().',
    plantilla: `# La nave puede HACER MATEMÁTICAS:
#
#   p = posicion()      -> [x, y] de la nave
#   faltan = 11 - p[0]  -> distancia a la base
#   hablar("Faltan " + str(faltan))
#
# Recorre la distancia exacta hasta la base
# sin pasaros ni un paso.

p = posicion()
faltan = 11 - p[0]
hablar("Base a " + str(faltan + 1) + " celdas")  # ¿correcto? Comprueba la fórmula

# TODO: mueve la nave exactamente «faltan» celdas
# hasta la base, sin pasaros ni un paso.
# Pista: mientras falte recorrido, avanza() y
# recalcula con posicion().

`,
    solucion: `p = posicion()
faltan = 11 - p[0]
hablar("Base a " + str(faltan) + " celdas")
while faltan > 1:
    avanza()
    faltan = 11 - posicion()[0]
avanza()
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 11, y: 3 },
      rocas: [[6, 6], [13, 1]],
      estrellas: [[4, 3], [8, 3]],
    },
    salidaEspera: ['Base a 10 celdas'],
    teoria: {
      titulo: 'Aritmética y conversiones',
      texto: 'Python calcula con los números: + - * // % y compara con > < == !=. Las posiciones son listas, asi que p[0] es la x. Para mezclar números con texto usa str(): "Llego en " + str(faltan) + " pasos".',
      ejemplo: `x = 8
y = 1
print(x > y, x - y, x % y)`,
    },
  },
  {
    id: 10,
    nombre: 'La bodega',
    concepto: 'Listas: guardar varias cosas',
    objetivo: 'Usa minar() para extraer las 2 estrellas del almacén superior y guarda su posición en una lista.',
    pista: 'Con la nave en (4,3): gira_izquierda(), minar(), gira_derecha(), 2 avanza(), gira_izquierda(), minar(), gira_derecha() y 3 avanza() hasta la base. Suma las posiciones con botin = botin + [minar()].',
    plantilla: `# minar() extrae la estrella de la celda
# delante (sin mover la nave) y devuelve su
# posición [x, y]. Las LISTAS guardan varias
# cosas en orden:
#
#   botin = []
#   botin = botin + [minar()]
#
# Sube al almacén, mina las 2 estrellas
# guardando su posición, y vuelve a la base.

botin = []

`,
    solucion: `botin = []
for i in range(3):
    avanza()
gira_izquierda()
botin = botin + [minar()]
gira_derecha()
for i in range(2):
    avanza()
gira_izquierda()
botin = botin + [minar()]
gira_derecha()
for i in range(3):
    avanza()
print(botin)
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 9, y: 3 },
      rocas: [[8, 7], [2, 9], [12, 5]],
      estrellas: [[4, 2], [6, 2]],
    },
    requisito: { estrellasRecogidas: 2, recursos: 2 },
    teoria: {
      titulo: 'Listas',
      texto: 'Una lista agrupa varios valores entre corchetes: botin = [[1, 2], "oro"]. Puedes sumarle elementos con botin + [nuevo] (crea una lista nueva) y medir su tamaño con len(botin). minar() devuelve una lista, así que cada extracción se añade tal cual.',
      ejemplo: `botin = [[1, 2], "oro"]
print(botin, len(botin))`,
    },
  },
  {
    id: 11,
    nombre: 'La obra del sector',
    concepto: 'Diccionarios y construir()',
    objetivo: 'Mina todo el mineral del pasillo, llénalo en un diccionario y construye la obra de la base.',
    pista: 'inventario = {"mineral": 0}; en el bucle, si hay_estrella(): minar() e inventario["mineral"] += 1. Al llegar a la base (hay obra) usa construir(): cuesta 5 recursos de tu nave. Recuerda: construir() usa los recursos del HUD (los que suma minar()), no el diccionario inventario.',
    plantilla: `# La base tiene una OBRA que reconstruir.
# Los DICCIONARIOS guardan valores con nombre:
#
#   inventario = {"mineral": 0}
#   inventario["mineral"] += 1
#
# minar() suma recursos. Construye con
# construir() cuando estés sobre la obra
# y tengas mineral suficiente.

inventario = {"mineral": 0}

`,
    solucion: `inventario = {"mineral": 0}
while not hay_meta():
    if hay_estrella():
        minar()
    inventario["mineral"] += 1
    avanza()
avanza()
construir()
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 11, y: 3 },
      obra: { x: 11, y: 3, coste: 5 },
      rocas: [[5, 7], [13, 9]],
      estrellas: [[2, 3], [4, 3], [6, 3], [8, 3], [10, 3]],
    },
    requisito: { construido: true },
    teoria: {
      titulo: 'Diccionarios',
      texto: 'Un diccionario asocia claves con valores: inventario = {"mineral": 0}. Lee y escribe con inventario["mineral"]. minar() añade recursos a la nave y construir() los gasta para levantar una obra: tienes que estar sobre ella y tener recursos suficientes. Ojo: construir() consume los recursos que tu nave ha minado (los que ves en el HUD), no el diccionario inventario. Ese diccionario es un ejercicio de Python para practicar; lo que de verdad paga la obra son los recursos de la nave.',
      ejemplo: `inventario = {"mineral": 0}
inventario["mineral"] += 5
print(inventario)`,
    },
  },
  {
    id: 12,
    nombre: 'Misión final del ingeniero',
    concepto: 'Todo mezclado: def + listas + diccionarios + obra',
    objetivo: 'Rompe el muro con disparar(), mina las 3 estrellas guardando cada posición, y construye la obra en la base.',
    pista: 'Crea recoger_estrella() que devuelva minar() si hay_estrella() y None si no. Dentro del bucle: pos = recoger_estrella(), si pos != None añádela a botin, dispara si hay_roca() y avanza. Al final construir() y hablar(). Ojo: construir() se paga con los recursos de la nave (los del HUD), no con el diccionario inventario.',
    plantilla: `# MISIÓN FINAL DEL INGENIERO: un muro de
# rocas bloquea el pasillo, hay 3 estrellas
# que MINAR (no basta con pasar por ellas)
# y una obra en la base.
#
# Usa TODO:
#   - def que devuelva minar() o None
#   - botin (lista) e inventario (diccionario)
#   - disparar() contra el muro
#   - construir() al llegar a la base

def recoger_estrella():
    pass

`,
    solucion: `def recoger_estrella():
    if hay_estrella():
        return minar()
    return None

botin = []
inventario = {"mineral": 0}
while not hay_meta():
    pos = recoger_estrella()
    if pos != None:
        botin = botin + [pos]
    inventario["mineral"] += 1
    if hay_roca():
        disparar()
    avanza()
avanza()
construir()
hablar("¡Misión completa, capitán!")
`,
    nivel: {
      nave: { x: 1, y: 8, dir: 0 },
      meta: { x: 13, y: 8 },
      obra: { x: 13, y: 8, coste: 3 },
      rocas: [[6, 4], [6, 5], [6, 6], [6, 7], [6, 8], [10, 2], [3, 2], [14, 4]],
      estrellas: [[4, 8], [8, 8], [11, 8]],
    },
    requisito: { construido: true, estrellasRecogidas: 3 },
    teoria: {
      titulo: 'Funciones que devuelven valores',
      texto: 'Una función puede devolver un dato con return: lo que escribas después de return viaja hasta quien la llamó. Si la función termina sin return (o return None), devuelve None. Así recoger_estrella() devuelve la posición minada… o None si no había nada. Y recuerda: construir() consume los recursos que tu nave ha minado (los que ves en el HUD), no el diccionario inventario; ese diccionario es solo un ejercicio de Python.',
      ejemplo: `def doble(n):
    return n * 2

print(doble(21))`,
    },
  },
  {
    id: 13,
    nombre: 'Registro de mineral',
    concepto: 'Listas y append()',
    objetivo: 'Mina las 2 estrellas de la ruta, anota cada posición en una lista y entrega el registro al llegar a la base.',
    pista: 'En cada celda: si hay_estrella(), añade minar() al final de la lista con registro.append(minar()) y luego avanza(). Al llegar, imprime el registro con una f-string.',
    plantilla: `# REGISTRO DE MINERAL: hay 2 estrellas en la ruta.
# MINARLAS con minar() y ANOTAR cada posición en
# una lista con .append():
#
#   registro = []
#   registro.append([3, 6])   # añade al final
#
# minar() devuelve la posición [x, y] minada, así
# que puedes anotarla directamente. Al final,
# imprime el registro con una f-string.

registro = []

# Tu bucle va aquí: si hay_estrella(): minar() y
# añádela a registro; luego avanza hacia la base.
`,
    solucion: `registro = []
while not hay_meta():
    if hay_estrella():
        registro.append(minar())
    avanza()
avanza()
print(f"Registro de mineral: {registro}")
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 10, y: 6 },
      rocas: [[5, 2], [8, 9], [12, 3]],
      estrellas: [[3, 6], [6, 6]],
    },
    requisito: { recursos: 2 },
    salidaFinal: ['Registro de mineral'],
    teoria: {
      titulo: 'Listas y append',
      texto: 'Una lista guarda varios valores en orden: registro = []. Con registro.append(x) añades x al final (la lista se modifica en sitio, no crea una copia). minar() devuelve la posición [x, y] minada, así que cada extracción se puede anotar tal cual. len(registro) mide cuántas posiciones hay.',
      ejemplo: `registro = []
registro.append([3, 6])
print(registro, len(registro))`,
    },
  },
  {
    id: 14,
    nombre: 'Inventario de la bodega',
    concepto: 'len() y for sobre listas',
    objetivo: 'Mina las 3 estrellas de la ruta, guárdalas en una lista y haz un resumen con len() y un for.',
    pista: 'Igual que el registro: mina cada estrella y añádela a minerales con .append(). Al final, len(minerales) dice cuántas hay y un for las recorre una a una.',
    plantilla: `# INVENTARIO DE LA BODEGA: 3 estrellas en la ruta.
# MINARLAS y guardar cada posición en la lista
# minerales. Al llegar a la base:
#   - imprime len(minerales) con una f-string
#   - recorre la lista con «for m in minerales:»
#     e imprime cada mineral.

minerales = []

# Tu bucle va aquí: si hay_estrella(): minar() y
# añádela a minerales con .append(); luego avanza().
`,
    solucion: `minerales = []
while not hay_meta():
    if hay_estrella():
        minerales.append(minar())
    avanza()
avanza()
print(f"Total de minerales: {len(minerales)}")
for m in minerales:
    print(f"Mineral recogido en {m}")
`,
    nivel: {
      nave: { x: 1, y: 2, dir: 0 },
      meta: { x: 12, y: 2 },
      rocas: [[4, 5], [8, 8], [13, 0]],
      estrellas: [[3, 2], [6, 2], [9, 2]],
    },
    requisito: { recursos: 3 },
    salidaFinal: ['Mineral recogido'],
    teoria: {
      titulo: 'for sobre listas',
      texto: 'Un for recorre los elementos de una lista uno a uno: for m in minerales: … En cada vuelta, m vale un elemento de la lista (en orden). Con len(minerales) sabes cuántas hay. Puedes combinarlo con f-strings para imprimir resúmenes.',
      ejemplo: `minerales = [[3, 2], [6, 2]]
for m in minerales:
    print(m)
print(len(minerales))`,
    },
  },
  {
    id: 15,
    nombre: 'Manifiesto de carga',
    concepto: 'Diccionarios: claves, in y for',
    objetivo: 'Mina las 2 estrellas de la ruta, anota el mineral en un diccionario y imprime el manifiesto completo.',
    pista: 'Crea manifiesto = {"hierro": 0} y súmale 1 cada vez que mines. Comprueba claves con "hierro" in manifiesto y repítelas con for mineral in manifiesto.',
    plantilla: `# MANIFIESTO DE CARGA: las estrellas de la ruta son
# mineral de hierro. Anótalo en un diccionario:
#
#   manifiesto = {"hierro": 0}
#   manifiesto["hierro"] += 1
#
# Usa «in» para comprobar si una clave existe y un
# «for» sobre las claves del diccionario para
# imprimir el manifiesto al llegar a la base.

manifiesto = {"hierro": 0}

# Tu bucle va aquí: mina las estrellas y suma al
# diccionario en cada una.
`,
    solucion: `manifiesto = {"hierro": 0}
while not hay_meta():
    if hay_estrella():
        minar()
        if "hierro" in manifiesto:
            manifiesto["hierro"] += 1
    avanza()
avanza()
for mineral in manifiesto:
    print(f"{mineral}: {manifiesto[mineral]} unidades")
`,
    nivel: {
      nave: { x: 1, y: 5, dir: 0 },
      meta: { x: 13, y: 5 },
      rocas: [[6, 8], [11, 2], [3, 10]],
      estrellas: [[4, 5], [9, 5]],
    },
    requisito: { recursos: 2 },
    salidaFinal: ['hierro: 2 unidades'],
    teoria: {
      titulo: 'Diccionarios',
      texto: 'Un diccionario asocia claves con valores: manifiesto = {"hierro": 0}. Lee y escribe con manifiesto["hierro"]. Con "hierro" in manifiesto compruebas si la clave existe, y for mineral in manifiesto recorre las claves en orden de inserción.',
      ejemplo: `manifiesto = {"hierro": 0}
manifiesto["hierro"] += 2
print("hierro" in manifiesto)
print(manifiesto)`,
    },
  },
  {
    id: 16,
    nombre: 'Semáforo de vuelo',
    concepto: 'Comparaciones encadenadas',
    objetivo: 'Vuela hasta la base recogiendo las 3 estrellas de paso y anuncia la zona verde con una comparación encadenada.',
    pista: 'Dentro del bucle, avanza() y guarda x = posicion()[0]. Si 2 <= x <= 9, anuncia la zona verde con una f-string.',
    plantilla: `# SEMÁFORO DE VUELO: sin requisito, solo llega a la
# base. Las 3 estrellas se recogen al pasar por
# ellas con avanza().
#
# Puedes encadenar comparaciones al estilo matemático:
#   if 2 <= x <= 9:   # ¿x vale entre 2 y 9?
#
# posicion() devuelve [x, y], así que
# x = posicion()[0] es tu columna actual. Anuncia la
# zona verde cuando estés dentro.

# Tu bucle va aquí: avanza(), calcula x y anuncia.
`,
    solucion: `while not hay_meta():
    avanza()
    x = posicion()[0]
    if 2 <= x <= 9:
        print(f"Zona verde: x vale {x}")
avanza()
`,
    nivel: {
      nave: { x: 1, y: 1, dir: 0 },
      meta: { x: 14, y: 1 },
      rocas: [[5, 5], [9, 8], [12, 10]],
      estrellas: [[4, 1], [7, 1], [11, 1]],
    },
    salidaEspera: ['Zona verde'],
    teoria: {
      titulo: 'Comparaciones encadenadas',
      texto: 'Puedes encadenar comparaciones al estilo matemático: 2 <= x <= 9 significa «x es mayor o igual que 2 Y menor o igual que 9». Funciona con números y con textos. Y recuerda: posicion() devuelve [x, y], así que x = posicion()[0] te da la columna actual de la nave.',
      ejemplo: `x = 5
print(2 <= x <= 9)
print(9 <= x <= 2)`,
    },
  },
  {
    id: 17,
    nombre: 'Aduana de mineral',
    concepto: 'Diccionarios + obra',
    objetivo: 'Mina las 4 estrellas de la ruta, llévalas anotadas en un diccionario y construye la obra de la aduana.',
    pista: 'Mina las 4 estrellas anotándolas en el diccionario. La obra está justo en la celda de la base: aparca encima y llama a construir(); se paga con los recursos del HUD, no con el diccionario.',
    plantilla: `# ADUANA DE MINERAL: 4 estrellas en la ruta y una
# OBRA en la base que cuesta 4 recursos.
#
#   inventario = {"mineral": 0}
#   inventario["mineral"] += 1
#
# Mina las estrellas con minar(), anótalas en el
# diccionario y, al aparcar sobre la obra, usa
# construir(). Ojo: construir() paga con los
# recursos de la nave (los del HUD), no con el
# diccionario inventario.

inventario = {"mineral": 0}

# Tu bucle va aquí: mina, anota y avanza. Al final
# aparca sobre la obra y construye.
`,
    solucion: `inventario = {"mineral": 0}
while not hay_meta():
    if hay_estrella():
        minar()
        inventario["mineral"] += 1
    avanza()
avanza()
construir()
cantidad = inventario["mineral"]
print(f"Inventario anotado: {cantidad} minerales")
`,
    nivel: {
      nave: { x: 1, y: 4, dir: 0 },
      meta: { x: 12, y: 4 },
      obra: { x: 12, y: 4, coste: 4 },
      rocas: [[6, 7], [13, 9], [4, 10]],
      estrellas: [[3, 4], [5, 4], [8, 4], [10, 4]],
    },
    requisito: { construido: true },
    teoria: {
      titulo: 'Diccionarios y obra',
      texto: 'El diccionario inventario = {"mineral": 0} es tu libreta de cuenta: anota lo que minas con inventario["mineral"] += 1. Pero ojo: la obra se paga sola, con los recursos que tu nave ha minado (los que ves en el HUD). Para construirla tienes que aparcar encima de ella y tener recursos suficientes: construir() los descuenta. El diccionario es solo un ejercicio de Python.',
      ejemplo: `inventario = {"mineral": 0}
inventario["mineral"] += 3
print(inventario["mineral"])`,
    },
  },
  {
    id: 18,
    nombre: 'Misión final del capítulo 3',
    concepto: 'Repaso: listas + dicts + f-string + obra',
    objetivo: 'Abre el muro con disparar(), mina las 3 estrellas anotándolas, y construye la obra de la base.',
    pista: 'Mina las 3 estrellas anotándolas en botin, dispara cuando haya roca delante y construye al llegar. La obra cuesta 3: necesitas minar las 3 estrellas.',
    plantilla: `# MISIÓN FINAL DEL CAPÍTULO 3: un muro de rocas en
# el pasillo, 3 estrellas que MINAR (pasar por ellas
# no basta) y una obra en la base que cuesta 3.
#
# Usa TODO: listas con .append(), diccionario,
# f-string, disparar() contra el muro y construir().
#
#   botin = []
#   inventario = {"mineral": 0}

botin = []
inventario = {"mineral": 0}

# Tu bucle va aquí: mina y anota, dispara si
# hay_roca() y avanza. Al final, construye.
`,
    solucion: `botin = []
inventario = {"mineral": 0}
while not hay_meta():
    if hay_estrella():
        botin.append(minar())
        inventario["mineral"] += 1
    if hay_roca():
        disparar()
    avanza()
avanza()
construir()
print(f"Botín anotado: {len(botin)} piezas")
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 13, y: 6 },
      obra: { x: 13, y: 6, coste: 3 },
      rocas: [[6, 3], [6, 4], [6, 5], [6, 6], [6, 7], [6, 8], [9, 2], [12, 9]],
      estrellas: [[3, 6], [4, 6], [5, 6]],
    },
    requisito: { construido: true, estrellasRecogidas: 3 },
    teoria: {
      titulo: 'Repaso del capítulo 3',
      texto: 'Juntas todo: listas con append(), diccionarios con claves, f-strings para el informe y construir() para la obra (que se paga con los recursos del HUD). Recuerda: minar() suma recursos y estrellasRecogidas; pasar por una estrella con avanza() la recoge pero NO da recursos.',
      ejemplo: `botin = []
botin.append([3, 6])
print(f"Total: {len(botin)} piezas")`,
    },
  },
  {
    id: 19,
    nombre: 'Tu primera función con parámetros',
    concepto: 'def con parámetros',
    objetivo: 'Crea una función volar(pasos) que recorra «pasos» celdas y úsala tres veces para llegar a la base.',
    pista: 'Una llamada a volar(4) recorre 4 celdas. La base está a 12 celdas: ¿cuántas llamadas necesitas?',
    plantilla: `# TU PRIMERA FUNCIÓN CON PARÁMETROS:
# define volar(pasos) que recorra «pasos» celdas con
# un bucle for y avanza() dentro:
#
#   def volar(pasos):
#       for i in range(pasos):
#           avanza()
#
# Luego llámala varias veces para llegar a la base
# (está a 12 celdas de la nave).

def volar(pasos):
    pass

# Llama a volar(...) aquí abajo.
`,
    solucion: `def volar(pasos):
    for i in range(pasos):
        avanza()

volar(4)
volar(4)
volar(4)
`,
    nivel: {
      nave: { x: 1, y: 1, dir: 0 },
      meta: { x: 13, y: 1 },
      rocas: [[4, 4], [8, 7], [14, 5]],
      estrellas: [[5, 1], [9, 1], [12, 1]],
    },
    teoria: {
      titulo: 'Funciones con parámetros',
      texto: 'def volar(pasos): define una función que recibe un dato: el parámetro pasos vale lo que le pases al llamarla, volar(4). Dentro puedes usar ese valor con normalidad (range(pasos), aritmética…). Así una misma secuencia se reutiliza con distintos tamaños.',
      ejemplo: `def volar(pasos):
    return pasos * 2

print(volar(4))`,
    },
  },
  {
    id: 20,
    nombre: 'Vuelo parametrizado',
    concepto: 'Funciones con varios argumentos',
    objetivo: 'Crea tramo(pasos, giros) que avance «pasos» celdas y gire «giros» veces, y dibuja la ruta en L hasta la base.',
    pista: 'Piensa la ruta como una L: un tramo recto, un giro a la derecha y otro tramo recto más largo. Cada llamada a tramo() lleva sus dos números.',
    plantilla: `# VUELO PARAMETRIZADO: define tramo(pasos, giros):
# avanza «pasos» celdas y gira a la derecha «giros»
# veces (gira_derecha() dentro de un for).
#
# Luego encadena DOS llamadas para dibujar una ruta
# en L hasta la base: un tramo recto, un giro y
# otro tramo más largo.

def tramo(pasos, giros):
    pass

# Llama a tramo(...) dos veces aquí abajo.
`,
    solucion: `def tramo(pasos, giros):
    for i in range(pasos):
        avanza()
    for i in range(giros):
        gira_derecha()

tramo(5, 1)
tramo(6, 0)
`,
    nivel: {
      nave: { x: 1, y: 1, dir: 0 },
      meta: { x: 6, y: 7 },
      rocas: [[9, 3], [11, 8], [2, 9]],
      estrellas: [[3, 1], [5, 1], [6, 4]],
    },
    teoria: {
      titulo: 'Varios argumentos',
      texto: 'Una función puede recibir varios parámetros separados por comas: tramo(pasos, giros). Al llamarla, el primero vale lo del primer argumento y el segundo lo del segundo. El orden importa: tramo(5, 1) no es lo mismo que tramo(1, 5).',
      ejemplo: `def tramo(pasos, giros):
    return pasos + giros

print(tramo(5, 1))`,
    },
  },
  {
    id: 21,
    nombre: 'Devuelve valor',
    concepto: 'return con valor',
    objetivo: 'Crea una función que cuente los pasos hasta la base y devuelva el total; úsalo en un informe con f-string.',
    pista: 'Dentro de la función, suma 1 por cada avanza() y devuelve el total con return pasos. Después guárdalo e imprímelo en una f-string.',
    plantilla: `# DEVUELVE VALOR: crea una función que cuente los
# pasos hasta la base y devuelva ese número:
#
#   def avanzar_hasta_meta():
#       pasos = 0
#       while not hay_meta():
#           ...
#           pasos += 1
#       return pasos
#
# Hay rocas en el pasillo: dispara si hay_roca().
# Guarda el resultado de la función y úsalo en una
# f-string.

def avanzar_hasta_meta():
    pass

# Llama a la función, guarda su resultado y avanza
# el último paso hasta la base.
`,
    solucion: `def avanzar_hasta_meta():
    pasos = 0
    while not hay_meta():
        if hay_roca():
            disparar()
        avanza()
        pasos += 1
    return pasos

pasos = avanzar_hasta_meta()
avanza()
print(f"Distancia recorrida: {pasos} celdas")
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 13, y: 3 },
      rocas: [[5, 3], [9, 3], [3, 7], [11, 9]],
      estrellas: [[2, 3], [7, 3], [11, 3]],
    },
    salidaEspera: ['Distancia recorrida'],
    teoria: {
      titulo: 'return con valor',
      texto: 'Lo que escribas después de return viaja hasta quien llamó a la función: pasos = avanzar_hasta_meta() guarda el número devuelto. Una función que termina sin return devuelve None. Así calculas datos dentro de la función y los usas fuera, por ejemplo en una f-string.',
      ejemplo: `def doble(n):
    return n * 2

resultado = doble(21)
print(f"Doble: {resultado}")`,
    },
  },
  {
    id: 22,
    nombre: 'Descomposición',
    concepto: 'Funciones que trabajan juntas',
    objetivo: 'Divide el vuelo en dos funciones: una dispara si hay roca y la otra vuela hasta la base llamando a la primera.',
    pista: 'volar_hasta_meta() puede llamar a disparar_si_roca() en cada vuelta del bucle, justo antes de avanza().',
    plantilla: `# DESCOMPOSICIÓN: dos funciones que trabajan juntas.
# Una dispara si hay_roca() y la otra vuela hasta la
# base llamando a la primera en cada iteración:
#
#   def disparar_si_roca():
#       if hay_roca():
#           disparar()
#
#   def volar_hasta_meta():
#       while not hay_meta():
#           disparar_si_roca()
#           avanza()
#
# Hay un muro de rocas en el pasillo. Al salir del
# bucle, da el último paso hasta la base.

def disparar_si_roca():
    pass

def volar_hasta_meta():
    pass

# Llama a volar_hasta_meta() y termina de volar.
`,
    solucion: `def disparar_si_roca():
    if hay_roca():
        disparar()

def volar_hasta_meta():
    while not hay_meta():
        disparar_si_roca()
        avanza()

volar_hasta_meta()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 5, dir: 0 },
      meta: { x: 9, y: 5 },
      rocas: [[4, 5], [5, 5], [8, 2], [11, 9]],
      estrellas: [[2, 5], [7, 5]],
    },
    teoria: {
      titulo: 'Funciones que trabajan juntas',
      texto: 'Dividir un programa en funciones pequeñas facilita depurarlo: cada una hace una cosa. Una función puede llamar a otra dentro de su cuerpo: volar_hasta_meta() usa disparar_si_roca() en cada vuelta del bucle. El código queda organizado y reutilizable.',
      ejemplo: `def doble(n):
    return n * 2

def cuadruple(n):
    return doble(doble(n))

print(cuadruple(3))`,
    },
  },
  {
    id: 23,
    nombre: 'Funciones + listas',
    concepto: 'Pasar listas a funciones',
    objetivo: 'Crea registrar(inventario) que mine la estrella de delante, la añada a la lista y devuelva True; pásale tu bodega en cada paso.',
    pista: 'Pásale bodega a registrar(bodega) en cada vuelta del bucle: el append() dentro de la función modifica tu lista directamente (en sitio).',
    plantilla: `# FUNCIONES + LISTAS: crea registrar(inventario) que
# mine la estrella de delante (si hay_estrella()), la
# añada a la lista con .append() y devuelva True
# (o False si no había nada).
#
# Pásale tu lista «bodega» en cada paso del bucle:
# la función la modifica en sitio, no crea una copia.
# Al final imprime len(bodega) con una f-string.

def registrar(inventario):
    pass

bodega = []

# Tu bucle va aquí: llama a registrar(bodega) y
# avanza. Al llegar a la base, imprime el resumen.
`,
    solucion: `def registrar(inventario):
    if hay_estrella():
        inventario.append(minar())
        return True
    return False

bodega = []
while not hay_meta():
    registrar(bodega)
    avanza()
avanza()
print(f"Bodega: {len(bodega)} minerales anotados")
`,
    nivel: {
      nave: { x: 1, y: 8, dir: 0 },
      meta: { x: 12, y: 8 },
      rocas: [[4, 4], [10, 2], [7, 10]],
      estrellas: [[3, 8], [6, 8], [9, 8]],
    },
    salidaEspera: ['Bodega'],
    teoria: {
      titulo: 'Pasar listas a funciones',
      texto: 'Las listas se pueden pasar como argumento a una función, y la función las modifica en sitio: un append() dentro de registrar() cambia tu lista bodega directamente (no crea una copia). El return puede devolver la lista o un dato extra, como True si minó.',
      ejemplo: `def anotar(caja):
    caja.append("oro")
    return caja

caja = []
anotar(caja)
print(caja)`,
    },
  },
  {
    id: 24,
    nombre: 'Misión final: el jefe',
    concepto: 'Repaso final: funciones + listas + dicts + obra',
    objetivo: 'Abre el muro con funciones, mina las 5 estrellas anotándolas en una lista y un diccionario, y construye la obra que cuesta 5.',
    pista: 'minar_en(inventario) puede devolver True si minó y False si no; úsalo para sumar al diccionario. Mina las 5 estrellas (la obra cuesta 5) y dispara contra el muro antes de avanzar.',
    plantilla: `# MISIÓN FINAL: EL JEFE. Un muro de rocas en el
# pasillo, 5 estrellas que MINAR y una obra en la
# base que cuesta 5 recursos.
#
# Usa funciones con parámetros y return, listas y
# diccionarios, disparar(), construir() y hablar().
#
#   def minar_en(inventario):   # True si minó
#   def abrir_paso():           # dispara si hay roca

def minar_en(inventario):
    pass

def abrir_paso():
    pass

botin = []
inventario = {"mineral": 0}

# Tu misión va aquí: mina y anota, abre el muro,
# avanza y construye al llegar. Termina con hablar().
`,
    solucion: `def minar_en(inventario):
    if hay_estrella():
        inventario.append(minar())
        return True
    return False

def abrir_paso():
    if hay_roca():
        disparar()

botin = []
inventario = {"mineral": 0}
while not hay_meta():
    if minar_en(botin):
        inventario["mineral"] += 1
    abrir_paso()
    avanza()
avanza()
construir()
cantidad = inventario["mineral"]
hablar(f"¡Jefe neutralizado! Minerales anotados: {cantidad}")
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 13, y: 6 },
      obra: { x: 13, y: 6, coste: 5 },
      rocas: [[7, 2], [7, 3], [7, 4], [7, 5], [7, 6], [7, 7], [7, 8], [7, 9], [3, 9], [10, 3], [14, 10]],
      estrellas: [[2, 6], [4, 6], [6, 6], [9, 6], [11, 6]],
    },
    requisito: { construido: true, estrellasRecogidas: 5 },
    teoria: {
      titulo: 'Repaso final',
      texto: 'Todo mezclado: funciones con parámetros y return, listas que se modifican en sitio, diccionarios como libreta de cuenta, f-strings y hablar() para el informe, y construir() para la obra (se paga con los recursos del HUD: mina las 5 estrellas antes de construir).',
      ejemplo: `def minar_en(caja):
    caja.append([2, 6])
    return len(caja)

caja = []
print(minar_en(caja))`,
    },
  },
  {
    id: 25,
    nombre: 'Cartas estelares',
    concepto: 'Listas anidadas: listas dentro de listas',
    objetivo: 'Suma todos los valores de la carta con un for anidado, imprime el total con una f-string y vuela hasta la base.',
    pista: 'El for exterior da cada fila (una lista) y el interior recorre sus valores: for fila in carta: for valor in fila: total += valor.',
    plantilla: `# CARTAS ESTELARES: la carta es una lista de listas
# (varias filas, cada una con sus números).
#
# Suma todos los valores con un for anidado e
# imprime el total con una f-string. Después
# vuela hasta la base.

carta = [[3, 1], [4, 2], [0, 5]]

# Tu bucle anidado va aquí: recorre cada fila y
# suma sus valores en «total».

total = 0

# Vuela hasta la base y termina.
`,
    solucion: `carta = [[3, 1], [4, 2], [0, 5]]

total = 0
for fila in carta:
    for valor in fila:
        total += valor
print(f"Total de la carta: {total}")

while not hay_meta():
    avanza()
avanza()
print("¡Carta estelar entregada!")
`,
    nivel: {
      nave: { x: 1, y: 5, dir: 0 },
      meta: { x: 13, y: 5 },
      rocas: [[5, 2], [10, 8], [3, 9]],
      estrellas: [[4, 3], [8, 7]],
    },
    salidaEspera: ['Total de la carta'],
    teoria: {
      titulo: 'Listas dentro de listas',
      texto: 'Una lista puede contener otras listas: una carta de filas como [[3, 1], [4, 2]]. Para recorrerla se usan dos for: el exterior da cada fila (una lista) y el interior da cada valor de esa fila. Además puedes leer una posición concreta con carta[0][1]: fila 0, columna 1.',
      ejemplo: `carta = [[3, 1], [4, 2]]

for fila in carta:
    for valor in fila:
        print(valor)

print(carta[0][1])`,
    },
  },
  {
    id: 26,
    nombre: 'El sector más brillante',
    concepto: 'Indexar sublistas y medir con len()',
    objetivo: 'Encuentra el valor máximo del sector con un bucle (sin usar max()), imprime el tamaño del sector con len() y vuela hasta la base.',
    pista: 'Guarda sector[0][0] como máximo inicial y recorre todas las filas con un for anidado: si un valor es mayor, sustitúyelo.',
    plantilla: `# EL SECTOR MÁS BRILLANTE: cada celda del sector
# brilla con un número. Encuentra el máximo con
# un bucle (sin max()) e imprime el tamaño.

sector = [[2, 7, 4], [9, 1, 6], [3, 8, 5]]

# Tu bucle va aquí: compara cada valor con el
# máximo actual y guárdalo cuando sea mayor.

mejor = sector[0][0]

# Imprime el máximo y el tamaño del sector con
# len(), y luego vuela hasta la base.
`,
    solucion: `sector = [[2, 7, 4], [9, 1, 6], [3, 8, 5]]

mejor = sector[0][0]
for fila in sector:
    for valor in fila:
        if valor > mejor:
            mejor = valor
print(f"Lo más brillante vale {mejor}")

print(f"Sector de {len(sector)} filas y {len(sector[0])} columnas")

while not hay_meta():
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 3, dir: 0 },
      meta: { x: 13, y: 3 },
      rocas: [[6, 1], [11, 6], [4, 8]],
      estrellas: [[9, 1], [3, 6]],
    },
    salidaEspera: ['Lo más brillante'],
    teoria: {
      titulo: 'Leer posiciones concretas',
      texto: 'Los corchetes leen una posición exacta: sector[0] es la primera fila (una lista entera) y sector[0][1] el segundo valor de esa fila. len() mide cualquier lista, también una fila concreta: len(sector[0]) cuenta sus columnas.',
      ejemplo: `sector = [[2, 7, 4], [9, 1, 6]]

print(sector[0])
print(sector[0][1])
print(len(sector))
print(len(sector[0]))`,
    },
  },
  {
    id: 27,
    nombre: 'Inventario dual',
    concepto: 'Dicts con listas de valores',
    objetivo: 'Recorre el diccionario bodega con for, cuenta las unidades de cada clave con len(), súmalas todas, comprueba si el oro está guardado y vuela hasta la base.',
    pista: 'for clave in bodega recorre las claves del diccionario; con bodega[clave] accedes a su lista de unidades.',
    plantilla: `# INVENTARIO DUAL: la bodega es un diccionario
# donde cada clave apunta a una lista de unidades.
#
# Recorre las claves con «for clave in bodega»,
# cuenta las unidades de cada una con len(),
# súmalas y comprueba si el oro está guardado.

bodega = {"hierro": [4, 7, 2], "oro": [9, 3]}

# Tu bucle va aquí: recorre las claves, suma las
# unidades de cada lista y verifica el oro.

total = 0
`,
    solucion: `bodega = {"hierro": [4, 7, 2], "oro": [9, 3]}

total = 0
for clave in bodega:
    print(f"{clave}: {len(bodega[clave])} unidades")
    for unidad in bodega[clave]:
        total += unidad
print(f"Total inventariado: {total}")

if "oro" in bodega:
    print("El oro está en la bodega")

while not hay_meta():
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 7, dir: 0 },
      meta: { x: 13, y: 7 },
      rocas: [[5, 5], [10, 9], [3, 3]],
      estrellas: [[6, 9], [12, 4]],
    },
    salidaEspera: ['Total inventariado'],
    teoria: {
      titulo: 'Dicts con listas de valores',
      texto: 'Los valores de un diccionario pueden ser listas: bodega["oro"] te da la lista de oro. Un for sobre el diccionario recorre sus claves y con bodega[clave] accedes a la lista de esa clave. in comprueba si una clave existe.',
      ejemplo: `bodega = {"hierro": [4, 7], "oro": [9]}

for clave in bodega:
    print(clave, len(bodega[clave]))

print("oro" in bodega)`,
    },
  },
  {
    id: 28,
    nombre: 'Búsqueda en la carta',
    concepto: 'Recorrer con índices: range(len(...))',
    objetivo: 'Encuentra dónde está el valor 9 en la carta con un doble bucle de índices e imprime su posición (fila, columna). Después vuela hasta la base.',
    pista: 'for i in range(len(carta)) numera las filas y for j in range(len(carta[i])) las columnas: carta[i][j] es el valor de la fila i y la columna j.',
    plantilla: `# BÚSQUEDA EN LA CARTA: la carta es una lista de
# listas y quieres saber dónde está un valor.
#
# Recorre las filas con range(len(carta)) y las
# columnas con range(len(carta[i])), compara y
# imprime la posición (fila, columna).

carta = [[3, 1], [4, 9], [0, 5]]

objetivo = 9

# Tu búsqueda va aquí: doble bucle con i y j,
# compara carta[i][j] con objetivo e imprime
# la posición cuando coincida.
`,
    solucion: `carta = [[3, 1], [4, 9], [0, 5]]

objetivo = 9
encontrada = False

for i in range(len(carta)):
    for j in range(len(carta[i])):
        if carta[i][j] == objetivo:
            print(f"Encontrado en fila {i}, columna {j}")
            encontrada = True

if not encontrada:
    print("No estaba en la carta")

while not hay_meta():
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 4, dir: 0 },
      meta: { x: 13, y: 4 },
      rocas: [[7, 2], [11, 8], [4, 9]],
      estrellas: [[5, 1], [9, 7]],
    },
    salidaEspera: ['Encontrado en fila'],
    teoria: {
      titulo: 'Recorrer con índices',
      texto: 'Con range(len(carta)) numeras las filas desde 0 y carta[i] lee la fila i; un segundo bucle con j recorre las columnas, así carta[i][j] es el valor de la fila i y la columna j. Comparando con == encuentras cualquier valor y sabes exactamente dónde está.',
      ejemplo: `carta = [[3, 1], [4, 9]]

for i in range(len(carta)):
    for j in range(len(carta[i])):
        if carta[i][j] == 9:
            print(f"Fila {i}, columna {j}")`,
    },
  },
  {
    id: 29,
    nombre: 'Recuento por fila',
    concepto: 'Comparaciones encadenadas sobre listas anidadas',
    objetivo: 'Cuenta cuántas filas de medidas tienen sus dos valores en el rango 3..8 con comparaciones encadenadas, imprime el resultado y vuela hasta la base.',
    pista: 'Comprueba cada fila con 3 <= fila[0] <= 8 and 3 <= fila[1] <= 8 y suma una «bonita» cada vez que se cumplan las dos condiciones.',
    plantilla: `# RECUENTO POR FILA: cada fila de medidas tiene
# dos valores y quieres saber cuántas filas
# tienen sus dos números en el rango 3..8.
#
# Usa comparaciones encadenadas 3 <= valor <= 8
# unidas con and, y suma las filas que pasen.

medidas = [[4, 7], [2, 9], [8, 1], [5, 6]]

# Tu recuento va aquí: recorre las filas,
# comprueba las dos condiciones encadenadas y
# suma las que cumplan.

bonitas = 0
`,
    solucion: `medidas = [[4, 7], [2, 9], [8, 1], [5, 6]]

bonitas = 0
for fila in medidas:
    if 3 <= fila[0] <= 8 and 3 <= fila[1] <= 8:
        bonitas += 1
print(f"Filas dentro de rango: {bonitas}")

while not hay_meta():
    avanza()
avanza()
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 13, y: 6 },
      rocas: [[6, 3], [10, 9], [2, 10]],
      estrellas: [[8, 2], [4, 8]],
    },
    salidaEspera: ['Filas dentro de rango'],
    teoria: {
      titulo: 'Comparaciones encadenadas sobre filas',
      texto: 'Puedes escribir condiciones matemáticas en una sola línea: 3 <= valor <= 8 significa «valor vale entre 3 y 8, ambos incluidos». Únelas con and para exigir dos condiciones a la vez y contar cuántas filas de una lista anidada las cumplen.',
      ejemplo: `medidas = [[4, 7], [2, 9]]

bonitas = 0
for fila in medidas:
    if 3 <= fila[0] <= 8 and 3 <= fila[1] <= 8:
        bonitas += 1

print(bonitas)`,
    },
  },
  {
    id: 30,
    nombre: 'Misión final: la carta maestra',
    concepto: 'Repaso final: anidados + funciones + obra',
    objetivo: 'Abre el muro con disparar(), mina las 4 estrellas anotándolas en una lista, construye la obra que cuesta 4 y suma la carta maestra con una función. Termina con hablar().',
    pista: 'minar_en(cofre) mina la estrella de delante y la anota con append(); sumar_fila(fila) suma una fila. Mina las 4 estrellas (la obra cuesta 4) y dispara contra el muro antes de avanzar.',
    plantilla: `# MISIÓN FINAL: LA CARTA MAESTRA. Un muro de rocas
# en el pasillo, 4 estrellas que MINAR y una obra
# en la base que cuesta 4 recursos.
#
# Usa funciones, listas anidadas, disparar(),
# construir() y hablar().
#
#   def sumar_fila(fila):   # suma una fila
#   def minar_en(cofre):    # True si minó

def sumar_fila(fila):
    pass

def minar_en(cofre):
    pass

carta = [[3, 1], [4, 2], [0, 5]]

cofre = []

# Tu misión va aquí: mina y anota, abre el muro,
# avanza, construye y suma la carta al final.
# Termina con hablar().
`,
    solucion: `def sumar_fila(fila):
    total = 0
    for valor in fila:
        total += valor
    return total

def minar_en(cofre):
    if hay_estrella():
        cofre.append(minar())
        return True
    return False

carta = [[3, 1], [4, 2], [0, 5]]

cofre = []
while not hay_meta():
    minar_en(cofre)
    if hay_roca():
        disparar()
    avanza()
avanza()
construir()

total = 0
for fila in carta:
    total += sumar_fila(fila)
hablar(f"¡Carta maestra sellada! Total: {total}, estrellas minadas: {len(cofre)}")
`,
    nivel: {
      nave: { x: 1, y: 6, dir: 0 },
      meta: { x: 13, y: 6 },
      obra: { x: 13, y: 6, coste: 4 },
      rocas: [[7, 4], [7, 5], [7, 6], [7, 7], [7, 8], [3, 2], [10, 9], [2, 9]],
      estrellas: [[2, 6], [4, 6], [6, 6], [9, 6], [10, 2], [12, 9]],
    },
    requisito: { construido: true, estrellasRecogidas: 4 },
    salidaFinal: ['Carta maestra sellada'],
    teoria: {
      titulo: 'Repaso: datos anidados y funciones',
      texto: 'Todo mezclado: funciones que reciben una fila de la lista anidada, bucles que suman, minar() para pagar la obra con las estrellas minadas y hablar() para el informe final. Recuerda: las estructuras anidadas se leen (carta[i][j], bodega["clave"]) pero solo las listas se modifican con append().',
      ejemplo: `def sumar_fila(fila):
    total = 0
    for valor in fila:
        total += valor
    return total

carta = [[3, 1], [4, 2]]
print(sumar_fila(carta[0]))`,
    },
  },
];


if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Simulacion, registrarAPI, PyJuegoError, NIVELES, DIRS, NOMBRES_DIR };
}