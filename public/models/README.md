# Modelos GLB padrão (opcional)

Se você colocar arquivos aqui, o jogo carrega sozinho ao abrir:

- `personagem.glb` — substitui o corredor procedural (normalizado para 1,9 m de altura)
- `trem.glb` — substitui os trens (normalizado para 16 m de comprimento base)

Sem esses arquivos, o jogo usa os modelos procedurais normalmente.

Para testar um modelo só na sua sessão (sem subir pro repositório),
use a seção "Modelo GLB" dentro do Locker (👕) no jogo.

## Personagens já incluídos (public/models/personagens/)

| Arquivo | Nome no jogo | Altura |
| --- | --- | --- |
| `chibi-ninja.glb` (de `ChibiNinjaAvatar.glb`) | Chibi Ninja | 1,62 m |
| `esqueleto-street.glb` (de `SkeletonStreetCharacter.glb`) | Esqueleto Street | 1,92 m |
| `runner-ninja.glb` (de `StreetRunnerNinjaStyle.glb`) | Runner Ninja | 1,85 m |

Todos são modelos estáticos (sem animação embutida), virados para +Z no arquivo —
o jogo aplica rotação de 180° e um balanço corporal de corrida. Dá para trocar
qualquer um em `GLB_CHARACTERS` (`src/game/storage.ts`) ou no importador GLB do Locker.

## Capas GLB já incluídas (public/models/capas/)

| Arquivo | Nome no jogo | Origem |
| --- | --- | --- |
| `capa-brasil.glb` | Brasil | `Capa-Brasil.glb` (textura verde/amarela) |
| `capa-rb.glb` | RB | `Capa-RB.glb` (textura preta/prata) |

As duas usam a mesma malha de capa com animação de tecido "Vento" (morph targets),
rodada 180° e vestida nas costas do corredor — vale também sobre os personagens GLB.
Ficam no catálogo `CAPES` em `src/game/storage.ts` (`file`, `modelHeight`, `modelRotationY`).
