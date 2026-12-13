# Biosfera Viscosa

**Explora un planeta vivo. Recluta slimes. Construye una colonia capaz de prosperar en cada bioma.**

*Biosfera Viscosa* es un juego de estrategia y gestión de expediciones en un mundo abierto isométrico. En lugar de controlar cada criatura a cada instante, das órdenes a tu colonia: prepara un equipo, explora territorios desconocidos, reúne recursos y decide cuándo avanzar o volver a un refugio.

La aventura comienza con una pequeña colonia y una biocúpula. Cada expedición puede descubrir nuevas especies, pero el calor, el frío, el ácido y la energía limitada hacen que planificar el regreso sea tan importante como llegar lejos.

> **Estado del proyecto:** prototipo web en desarrollo. Se ejecuta localmente en un navegador; este repositorio no anuncia una versión alojada públicamente.

## Una colonia que evoluciona con el mundo

- **Explora cinco biomas conectados**, desde la pradera templada hasta la caldera volcánica, el glaciar, las grutas bioluminiscentes y el pantano ácido. La niebla de guerra oculta lo que todavía no has descubierto.
- **Organiza expediciones con propósito.** Selecciona slimes según sus elementos y energía, busca alimento y minerales, y lleva la carga de vuelta a un refugio para asegurarla.
- **Recluta criaturas salvajes.** El cebo de néctar puede calmarlas y atraerlas; asigna un slime de tu colonia para ganarte su confianza. Elegir un equipo con la afinidad adecuada también puede marcar la diferencia.
- **Amplía tu red de refugios.** Reúne una cuadrilla, encuentra una plaza y reúne minerales para construir una biocúpula. Los puestos seguros te permiten aventurarte más lejos.
- **Descubre y cruza especies.** Registra criaturas en el Atlas de Campo y combina progenitores para investigar variantes con rasgos heredados y mutaciones.
- **Observa cómo cada slime interactúa con el entorno.** Sus elementos, consistencias y características influyen en su movimiento, su resistencia y sus efectos en el mundo.

### Tu objetivo

Completa el **Atlas de Campo**: registra una especie nativa de cada hábitat, mantén una estación de investigación en cada región y crea un híbrido. Después podrás seguir explorando en modo libre.

## Controles

| Acción | Control |
| --- | --- |
| Seleccionar un slime | Clic izquierdo |
| Seleccionar varios | Arrastrar con clic izquierdo |
| Añadir o quitar de la selección | Mayús + clic; Mayús + arrastrar para añadir un grupo |
| Mover, explorar o interactuar con el objetivo | Clic derecho |
| Mover la cámara | `WASD`, flechas, arrastre con botón central o el borde de la pantalla |
| Acercar o alejar | Rueda del ratón |
| Centrar la cámara | `R` |

La barra de órdenes usa las teclas `1–6`: **1** explorar, **2** alimentar, **3** construir una biocúpula, **4** reproducir, **5** retirar la colonia y **6** cruzar genes. Las órdenes de alimentación, construcción y cría consumen recursos; el HUD muestra los costes y requisitos.

## Ejecutar el prototipo

Necesitas Node.js y `pnpm` (el proyecto declara `pnpm@12.18.0`). Desde la raíz del repositorio:

```sh
pnpm install
pnpm dev
```

Abre en el navegador la dirección local que indique Vite en la terminal. Para compilar y ejecutar las pruebas:

```sh
pnpm build
pnpm test
```

## Despliegue manual en AWS Amplify

El workflow `Deploy manually to AWS Amplify` publica únicamente cuando se inicia desde **Actions** en GitHub; no se ejecuta al hacer `push`. Configura estas variables en **Settings → Secrets and variables → Actions → Variables**:

- `AMPLIFY_APP_ID`: ID de la app de Amplify Hosting.
- `AWS_REGION`: región de la app.
- `AWS_ROLE_ARN`: ARN de un rol IAM que GitHub Actions pueda asumir mediante OIDC.

El rol necesita confiar en el proveedor OIDC `token.actions.githubusercontent.com`, limitado a este repositorio y al workflow iniciado desde `main`. Concede `amplify:CreateDeployment` y `amplify:StartDeployment` sobre `arn:aws:amplify:<region>:<account-id>:apps/<app-id>/branches/*`, y `amplify:GetJob` sobre los jobs de esas ramas (`.../branches/*/jobs/*`). En **Actions**, inicia el workflow desde `main` y especifica una rama ya existente de Amplify; el workflow compila esa rama y despliega el contenido de `dist`.

## Técnica y arquitectura

El cliente está hecho con TypeScript y Vite. Three.js dibuja el mundo 3D en un canvas WebGL; la simulación de juego se ejecuta en pasos fijos y se mantiene desacoplada del renderizado y del HUD. El estado del juego reside en memoria durante la sesión.

```mermaid
flowchart TD
    Browser["Navegador"] --> Main["main.ts<br/>bucle de juego y composición"]
    Main --> Input["InputController<br/>entradas y órdenes"]
    Input --> Simulation["simulation.ts<br/>simulación de paso fijo"]
    Simulation --> State["GameState<br/>estado de la partida"]
    Config["gameConfig.ts"] --> Simulation
    Model["model.ts"] --> Simulation
    Genetics["genetics.ts"] --> Simulation
    Physics["slimePhysics.ts"] --> Simulation
    Research["research.ts · objectives.ts<br/>restoration.ts"] --> Simulation
    State --> Renderer["WorldRenderer<br/>Three.js / WebGL"]
    Renderer --> World["OpenWorld<br/>terreno, biomas y niebla"]
    Renderer --> Actors["SlimeActor<br/>criaturas y efectos"]
    State --> HUD["Hud<br/>controles, mapa y Atlas"]
    HUD --> Input
    Renderer --> Input
    Vite["Vite + TypeScript"] -. "desarrollo y compilación" .-> Browser
```

### Piezas principales

- `src/game/`: modelo y configuración del mundo, entrada, simulación, física, genética, objetivos e investigación; incluye pruebas unitarias.
- `src/scene/`: cámara y renderizador Three.js, mundo abierto y actores visuales de los slimes.
- `src/ui/`: HUD, minimapa, equipo, diario y catálogo de especies.
- `src/main.ts`: conecta los controles, el estado, la simulación, la escena y la interfaz.
- Herramientas: `pnpm`, TypeScript, Vite, Three.js y Vitest.