# Cast AR — Guia para IAs criarem templates e preencherem jogos

O Cast AR expõe um schema oficial (`TEMPLATE-SCHEMA.json`) e uma API JavaScript (`window.__castArStudio`, `apiVersion: "2.0"`) para que qualquer IA ou automação crie **templates declarativos** e **preencha elencos/placares** sem editar código.

## 1. Exemplo mínimo de template JSON (`castar-templates-1`)

Cole/importe em **Projeto → Importar template JSON** ou chame `window.__castArStudio.upsertCustomTemplate(tpl)`:

```json
{
  "schema": "castar-templates-1",
  "templates": [
    {
      "id": "gol_rapido",
      "label": "Gol Rápido",
      "sports": ["futebol", "futsal", "fut7", "areia"],
      "defaults": { "size": 100, "x": 0, "y": 40, "yaw": 0, "tilt": 0 },
      "layers": [
        { "type": "panel", "x": 340, "y": 510, "w": 600, "h": 116, "cut": 18, "fill": "#09101df0", "stroke": "$accent", "lineWidth": 3 },
        { "type": "rect", "x": 360, "y": 510, "w": 560, "h": 5, "fill": "$team0" },
        { "type": "crest", "x": 420, "y": 568, "size": 86, "side": 0, "shadow": true },
        { "type": "text", "x": 665, "y": 550, "text": "{{team0.name}} {{team0.score}} × {{team1.score}} {{team1.name}}", "fontSize": 38, "fill": "$white", "maxWidth": 420 },
        { "type": "text", "x": 665, "y": 594, "text": "{{clock}} · {{event}}", "fontSize": 18, "font": "Inter", "fill": "$accent", "maxWidth": 420 }
      ]
    }
  ]
}
```

## 2. Tokens de cor e placeholders

- **Tokens de cor (`fill` / `stroke`)**: `$accent`, `$team0`, `$team1`, `$white`, `$black` (ou qualquer cor CSS/hex).
- **Placeholders dinâmicos (`text`)**:
  - Evento: `{{event}}`, `{{subtitle}}`, `{{sponsor}}`, `{{result}}`
  - Tempo: `{{clock}}`, `{{period}}`, `{{periods}}`
  - Times: `{{team0.name}}`, `{{team0.short}}`, `{{team0.score}}`, `{{team1.name}}`, `{{team1.short}}`, `{{team1.score}}`
  - Atleta destaque: `{{player.n}}`, `{{player.name}}`, `{{player.role}}`, `{{player.country}}`, `{{player.stats.0}}`, `{{player.stats.1}}`, `{{player.stats.2}}`

## 3. API JS (`window.__castArStudio`)

```js
// Preencher dados do jogo em 1 chamada
window.__castArStudio.fillMatchData({
  event: 'CAMPEONATO ESTADUAL',
  subtitle: 'Semifinal',
  sides: [
    { name: 'Flamengo', short: 'FLA', color: '#e11d48', score: 2 },
    { name: 'Palmeiras', short: 'PAL', color: '#16a34a', score: 1 }
  ]
});

// Ajustar posição, escala, rotação e inclinação (por template atual)
window.__castArStudio.setTransform({ size: 105, x: 0, y: -20, yaw: 0, tilt: 18 });

// Limpar todos os elencos padrão sem confirmação
window.__castArStudio.clearAllRosters({ confirmDialog: false });

// Adicionar ou remover template JSON customizado
window.__castArStudio.upsertCustomTemplate(templateObj);
window.__castArStudio.removeCustomTemplate('gol_rapido');
window.__castArStudio.listCustomTemplates();
```

## 4. Schema completo

Acesse `/ar-studio/TEMPLATE-SCHEMA.json` (também disponível no botão **Schema JSON (IA)** dentro do modal **Projeto**).
