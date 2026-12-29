# Dante Virtual Soundcard (ASIO) no CastDeck Local

O CastDeck fala **ASIO nativo** com o **Dante Virtual Soundcard (DVS)** da Audinate (e, de forma
genérica, com outros drivers ASIO de 64 bits do Windows). Com isso:

- **Entradas Dante → CastDeck**: canais que chegam ao PC pelo DVS (Rx no Dante Controller) viram
  fontes de áudio do mixer, como um microfone ou uma mesa externa.
- **CastDeck → Saídas Dante**: o **Programa (Master)** e os **buses A–G** podem ser enviados para
  pares de canais do DVS (Tx no Dante Controller) — para um console, PA, gravador ou encoder.
- O áudio trafega em **f32le 48 kHz** entre navegador e servidor local; o bridge reamostra
  automaticamente se o DVS estiver em 44,1 kHz ou 96 kHz.

O bridge nativo é o `castdeck-asio.exe` (`native/asio-bridge`, Rust, sem SDK proprietário linkado).
Detalhes técnicos e protocolo: [`native/asio-bridge/README.md`](../native/asio-bridge/README.md).

## Pré-requisitos

1. Windows 10/11 x64 com o **Dante Virtual Soundcard** instalado e **licença ativa**.
2. O DVS aberto/em execução, com uma **interface de rede** selecionada (preferencialmente Ethernet)
   e clock em **48 kHz** (44,1/96 kHz também funcionam, com reamostragem).
3. **Um programa por vez**: o DVS não compartilha o driver ASIO com DAWs, players ou outros apps.
   Feche quem estiver usando o DVS antes de ativar as entradas/saídas no CastDeck.
4. O app instalado já inclui `castdeck-asio.exe`. No modo desenvolvedor, compile:
   `cargo build --release --manifest-path native/asio-bridge/Cargo.toml` (ambiente MSVC).

## Usando no estúdio

Abra **Painel → Áudio → Dante / ASIO**.

1. **Configurações do dispositivo de áudio** (no estilo da tela *Audio device settings* do REAPER):
   - **Sistema de áudio**: `ASIO`.
   - **Driver ASIO**: um seletor com **todos os drivers ASIO x64 instalados** no Windows (o Dante
     Virtual Soundcard aparece primeiro). Ao trocar, o driver é sondado e o status aparece logo
     abaixo (canais, clock atual, buffer preferido, latência — ou o erro explicado com dicas para o
     DVS: licença/DVS fechado/em uso).
   - **Habilitar entradas** + **Primeiro / Último**: faixa de canais de entrada que o motor ASIO
     abre. As entradas disponíveis em “Entradas” ficam limitadas a essa faixa.
   - **Faixa de saída** + **Primeiro / Último**: mesma ideia para os canais de saída.
   - **Solicitar taxa de amostragem** e **Solicitar tamanho de bloco**: quando marcados, pedem ao
     driver a taxa (ex.: 44100/48000/96000 Hz) e o bloco (ex.: 128/256/512 quadros) ao abrir; sem
     marcar, o CastDeck usa o relógio e o buffer preferido do driver (e converte para 48 kHz se o
     relógio for diferente — a taxa pedida que o driver não aceita também cai para a atual).
   - **ASIO Configuration…**: abre o painel de configuração do próprio driver (o mesmo
     `controlPanel()` que o REAPER usa; com o motor rodando, abre no processo que segura o driver).
   - As alterações são **aplicadas automaticamente**: o servidor salva a configuração por driver em
     `data/db.json` (`settings.asio.devices`) e, se o motor estiver rodando, reinicia-o com a nova
     configuração. Conexões que ficaram fora da faixa habilitada são removidas com aviso.
   - O botão ↻ refaz a lista de drivers e a sonda.
2. **Entradas (Dante → CastDeck)**: escolha o par de canais dentro da faixa habilitada (ex.:
   `Canais 1–2`) e clique em **+ Adicionar entrada**. Ela entra no mixer como um canal `DANTE` (e
   aparece em **Áudio → Mixer**, com fader, mute, PGM, envio para buses etc.). Remover pelo painel
   ou pelo “×” do mixer desliga o WebSocket e libera o canal.
3. **Saídas (CastDeck → Dante)**: escolha o barramento (**Programa (Master)** ou **Bus A–G**), o par
   de canais dentro da faixa de saída e clique em **+ Adicionar saída**. Cada barramento pode ir para
   um par diferente; dois destinos não podem usar os mesmos canais.
4. **Tom 440 Hz**: envia um tom curto nos canais daquela saída para conferir o roteamento no Dante
   Controller (medidor de nível) ou no equipamento destino.
5. As conexões são **salvas no navegador** (por estúdio) e restauradas ao abrir o estúdio.

### Roteando no Dante Controller

O DVS aparece na aba **Network** com o nome deste computador. Em **Routing**:

| Direção | No Dante Controller | No CastDeck |
|---|---|---|
| Console/transmissor → PC | assine as saídas do equipamento nas colunas **Rx** do PC (DVS) | **Entradas** — canais 1–2, 3–4… |
| PC → console/PA/gravador | assine as colunas **Tx** do PC (DVS) nas entradas do destino | **Saídas** — Programa ou bus A–G → par de canais |

Sem nenhum equipamento Dante por perto, o DVS ainda pode ser testado em loopback: assine os **Tx** do
PC nos **Rx** do próprio PC no Dante Controller e use o tom de teste.

## API local (para automação/diagnóstico)

Tudo é exclusivo de `localhost` (`isLocalReq`), como NDI/OMT:

- `GET /api/asio/status` — bridge, nome do PC, motor ativo, estatísticas, sessões.
- `GET /api/asio/drivers[?refresh=1]` — drivers ASIO de 64 bits registrados (Dante primeiro).
- `GET /api/asio/driver?driver=<CLSID|nome>[&refresh=1]` — sonda um driver (canais, taxas, buffer,
  taxa/bloco solicitados) + `config` do dispositivo.
- `GET /api/asio/config[?driver=<CLSID|nome>]` — configuração do dispositivo (faixas, taxa/bloco).
- `PUT /api/asio/config` — `{ driver, config: { inputs:{enabled,first,last}, outputs:{first,last},
  requestRate:{enabled,value}, requestBuffer:{enabled,value} } }` (parcial; valida e reinicia o
  motor em uso; canais em índice 0-based, `last >= first`, taxa 8000–384000, bloco 16–16384).
- `POST /api/asio/control-panel` — `{ driver }` — abre o `controlPanel()` do driver (motor em uso ou
  processo `castdeck-asio panel`).
- `POST /api/asio/test-tone` — `{ driver, channels:[0,1], hz:440, seconds:2.5, level:0.2 }`.
- `POST /api/asio/engine/stop` — `{ driver? }` (sem driver: para todos os motores).
- WebSocket `ws://localhost:3000/asio/capture?driver=<CLSID>&channels=0,1` — envia JSON `hello`
  e depois frames binários PCM f32le 48 kHz entrelaçados.
- WebSocket `ws://localhost:3000/asio/playback?driver=<CLSID>&channels=0,1` — recebe frames
  binários PCM f32le 48 kHz; o servidor pede quadros (`pull`) no ritmo do relógio ASIO.

## Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| “Driver ASIO não encontrado” | DVS não instalado ou registro x64 ausente. Reinstale o Dante Virtual Soundcard. |
| “O Dante Virtual Soundcard não respondeu ao ASIO… Error connecting to Dante Virtual Soundcard Manager” | DVS fechado, licença expirada/não ativada, sem interface de rede ou serviço `dvs.manager` parado. Abra o DVS, confira licença e adaptador; reinicie o serviço se preciso. |
| Falha ao criar buffers / driver em uso | Outro app está com o DVS aberto (um host por vez). Feche-o e clique em ↻. |
| Entrada sem som | Confira no Dante Controller se há assinatura **Rx do PC** e clock lock; veja o medidor da fonte no Mixer. |
| Saída muda | O barramento escolhido precisa ter áudio; use **Tom 440 Hz** e confira o medidor **Tx do PC** no Dante Controller. |
| Som “picotando” | Rede/DVS saturados ou buffer muito baixo; aumente a latência no DVS, use Ethernet e feche apps pesados. |
| Painel diz “Indisponível” no Windows | `castdeck-asio.exe` ausente ao lado do executável (build de desenvolvimento sem compilar o bridge). |

## Arquitetura (resumo)

```
Mixer (WebAudio 48 kHz)                       Servidor Node (localhost)                   castdeck-asio.exe (Rust)
──────────────────────                        ─────────────────────────                   ───────────────────────
asio-capture-worklet ◄─ PCM f32le ── /asio/capture WS ──┐
                                                        ├─ AsioService ── stdout JSON+PCM ── engine ASIO full-duplex (DVS)
asio-playback-worklet ─ PCM f32le ──► /asio/playback WS ─┘                 ◄─ stdin JSON+PCM ── (uma sessão por driver)
(busca Programa/bus A–G no mixer)              (pull no ritmo do relógio ASIO)
```

- **Um motor por driver**: o DVS só permite um host; um único `castdeck-asio engine` abre todos os
  canais (in/out) e atende todas as entradas/saídas do estúdio.
- **Motor sob demanda**: inicia ao conectar a primeira entrada/saída e para após 15 s sem sessões.
- **Reset do driver** (mudança de canais/taxa no DVS): o bridge sai com código 3, o servidor
  reinicia o motor e revalida as sessões abertas.
