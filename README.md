# 🏃 Rushboard — Desafio No Coin

Um endless runner 3D no navegador inspirado em jogos como o **Subway Tournament (No Coin)**:
corra em 3 pistas, desvie de trens e barreiras — **e não toque em nenhuma moeda**. Um toque numa moeda, num trem ou numa barreira encerra a corrida. Quanto tempo você aguenta?

Feito com **Three.js + TypeScript + Vite**. Sem assets externos: personagem, trens, cidade e sons são todos gerados por código (procedurais).

## Como jogar

| Ação | Teclado | Celular |
| --- | --- | --- |
| Trocar de pista | `←` `→` ou `A` `D` | deslizar ←/→ ou botões |
| Pular | `↑`, `W` ou `Espaço` | deslizar ↑ |
| Rolar por baixo | `↓` ou `S` | deslizar ↓ |
| Pausar | `P` / `Esc` | botão ❚❚ |

- **Trilha de moedas no chão** → pule por cima (ou troque de pista).
- **Moedas no ar** → role por baixo ou desvie; pular nelas é cair na armadilha.
- **Arco de moedas sobre barreira** → aquela pista é uma armadilha: desvie.
- **Rampa listrada** → sobe no teto do trem, um ótimo caminho… mas há moedas lá também.
- **Barreira baixa** → pule. **Barreira alta** → role.

## Modos de jogo

- **▶ Normal** — sem música; a velocidade sobe por níveis até ×4.
- **♪ Ritmo** — o céu, as fileiras de barras de visualização e a velocidade seguem a música. Use a batida gerada (118 BPM, sintetizada) ou **envie seu próprio arquivo de áudio**; quando a música dropa, segure-se.
- **≋ Treino** — só situações difíceis em sequência: moedas triplas, zig-zag, portões, trens duplos e paredes.
- **◆ Ranked** — fila com rival do seu nível (fantasma no mesmo percurso). Ganhe/perca pontos e suba de **Ferro → Bronze → Prata → Ouro → Platina → Diamante → Mítico → Lenda**.
- **⚔ 1v1** — (a) por **código** (mesmo percurso para você e seu amigo; placar primeiro a 3) ou (b) **no mesmo PC**: o Jogador 1 corre, o Jogador 2 repete o percurso com o fantasma do P1 ao lado. Primeiro a 3 rodadas.
- **♛ Torneio** — chave mata-mata (quartas → semifinal → final) contra rivais cada vez mais fortes. Vencer desbloqueia a **capa Campeão do Torneio**.

Inclui ainda: **locker** com 6 moletons e 8 capas, **ranking local** por tempo sobrevivido, recordes pessoais por modo e perfil com nome editável — tudo salvo no `localStorage`.

## Arquitetura

```
index.html                  shell + todas as telas (lobby, HUD, folhas, modais)
src/main.ts                 fluxo das telas, modos, ranked/1v1/torneio, ranking local
src/style.css               visual (vidro escuro, acentos por modo)
src/game/engine.ts          Three.js: cena, personagem, física, colisões, pools, fantasma
src/game/course.ts          geração determinística do percurso (seed → patterns) e velocidade
src/game/bot.ts             simulação do corredor fantasma (mesma seed/padrões)
src/game/audio.ts           SFX sintetizados + beat gerado + música enviada (WebAudio)
src/game/storage.ts         perfil, rank, locker, recordes (localStorage)
src/game/supabase.ts        cliente Supabase (ranking online, ranked, 1v1 por código)
supabase/schema.sql         migration aplicada no projeto blocks-surf (referência)
```

O percurso é **determinístico por seed**: a mesma seed gera exatamente os mesmos padrões. É isso que permite ranked/1v1 justos — o fantasma corre o mesmo traçado, simulado por `bot.ts` enxergando os padrões com erros por habilidade.

## Rodando localmente

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + build de produção
```

## Online com Supabase (já ligado) ✅

O jogo usa o projeto **blocks-surf** (`fjkjkbgsbnopjeqvdbdc`, sa-east-1), que já tinha a tabela `scores`.
Uma migration `rushboard_online` foi aplicada em 2026-12-27:

- novas colunas `time_ms`, `cause` e `recording` (fantasma do 1v1) em `scores`;
- modos `ranked`, `duel` e `tournament` liberados na constraint de `mode`;
- índices `(mode, time_ms)` e `(seed, time_ms)`;
- **INSERT liberado para `anon`** (antes só havia SELECT — o jogo não conseguia enviar runs), mantendo a leitura pública do ranking.

Com isso, no ar:

- **Ranking online** — a sheet de classificação lê `scores` ordenado por `time_ms` (com fallback para os recordes locais se a consulta falhar ou estiver vazia). Toda corrida de 3s+ é enviada ao finalizar.
- **Ranked com gente de verdade** — a fila busca jogadores reais do ranking (melhor tempo por nome) e calibra a habilidade do fantasma pelo recorde deles; sem ninguém online, entra um rival da casa.
- **1v1 por código de verdade** — correr um código salva sua gravação (`recording`) com a seed do código; quem entrar com o mesmo código depois corre contra o seu fantasma.

Configuração: `src/game/supabase.ts` já aponta para o projeto com a chave **publishable** (pública por design; a tabela é protegida por RLS + constraints). Para trocar de projeto, defina na Vercel `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (ver `.env.example`).

> Modelo atual é "anônimo confiável" (sem login): dá para alguém forjar um tempo via API. O próximo passo natural é Supabase Auth para vincular runs à conta — a estrutura (insert/read + RLS) já comporta isso trocando as policies para `auth.uid()`.

## Deploy (Vercel)

Conecte o repositório na Vercel — framework **Vite**, build `npm run build`, saída `dist`. Nenhuma variável é obrigatória (o fallback do Supabase já vem no código); defina as `VITE_SUPABASE_*` apenas se trocar de projeto.

---

> Projeto de fã, sem afiliação com Subway Surfers/SYBO. Toda a arte e o áudio são originais/procedurais.
