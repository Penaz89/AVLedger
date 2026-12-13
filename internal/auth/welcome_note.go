package auth

import (
	"database/sql"
	"log"
	"strings"
)

type sqlExecer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

type welcomeNoteTemplate struct {
	Title string
	Body  string
}

func welcomeMarkdownNote(lang string) welcomeNoteTemplate {
	switch strings.ToLower(strings.TrimSpace(lang)) {
	case "it":
		return welcomeNoteTemplate{
			Title: "Guida rapida Markdown & Notes",
			Body: `Benvenuto in **Notes & Ref**! Questa nota mostra come formattare i tuoi appunti tecnici con **Markdown**.
Puoi cliccare **MODIFICA** per vedere il testo originale oppure **eliminarla** quando non ti serve più.

## Formattazione testo
- **Grassetto**: ` + "`**testo**`" + ` · *Corsivo*: ` + "`*testo*`" + ` · ~~Barrato~~: ` + "`~~testo~~`" + `
- Riferimenti e P/N in codice inline: ` + "`AMM 32-41-11`" + ` · ` + "`P/N MS28775-012`" + `
- Link cliccabile: ` + "`[EASA](https://www.easa.europa.eu)`" + ` · Link ad altra nota: ` + "`[[Titolo nota]]`" + ` o tasto ` + "`🔗`" + `

## Callout & Avvisi
> CAUTION: Usa ` + "`>`" + ` a inizio riga per evidenziare avvisi, note di sicurezza o handover di turno.

## Checklist interattiva
Le checklist con ` + "`- [ ]`" + ` sono **cliccabili direttamente** in lettura e si salvano in automatico:
- [x] Apri questa nota e guarda il risultato formattato
- [ ] Clicca questa casella per provare la checklist interattiva
- [ ] Premi ` + "`Ctrl+F`" + ` (o l'icona lente in alto) e prova **FILTRA** per cercare dentro la nota

## Tabelle (es. coppie / P/N / fluidi)
| Voce | Riferimento / Valore |
| --- | --- |
| Serraggio dado ruota | ` + "`AMM 32-41-11`" + ` |
| Fluido idraulico | ` + "`Type IV Phosphate Ester`" + ` |
| Verifica pressione gomme | ` + "`Daily / Transit`" + ` |

## Blocco codice / testo preformattato
` + "```" + `
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
` + "```" + `

---
**Tip:** Nell'editor puoi usare la barra rapida (` + "`B I H • ☑ </> > ▦ 🔗`" + `), il tasto **` + "`?`" + `** per la legenda e **ANTEPRIMA** per controllare il risultato prima di salvare.`,
		}

	case "es":
		return welcomeNoteTemplate{
			Title: "Guía rápida de Markdown y Notas",
			Body: `¡Bienvenido a **Notes & Ref**! Esta nota muestra cómo dar formato a tus apuntes técnicos con **Markdown**.
Puedes pulsar **EDITAR** para ver la sintaxis original o **eliminarla** cuando ya no la necesites.

## Formato de texto
- **Negrita**: ` + "`**texto**`" + ` · *Cursiva*: ` + "`*texto*`" + ` · ~~Tachado~~: ` + "`~~texto~~`" + `
- Referencias y P/N en código en línea: ` + "`AMM 32-41-11`" + ` · ` + "`P/N MS28775-012`" + `
- Enlace clicable: ` + "`[EASA](https://www.easa.europa.eu)`" + ` · Enlace a otra nota: ` + "`[[Título nota]]`" + ` o botón ` + "`🔗`" + `

## Avisos y notas destacadas
> CAUTION: Usa ` + "`>`" + ` al inicio de una línea para resaltar avisos de seguridad o relevos de turno.

## Checklist interactiva
Las listas con ` + "`- [ ]`" + ` se pueden **marcar directamente** al leer la nota y se guardan automáticamente:
- [x] Abre esta nota para ver el formato renderizado
- [ ] Haz clic en esta casilla para probar la checklist interactiva
- [ ] Pulsa ` + "`Ctrl+F`" + ` (o el icono de lupa arriba) y prueba **FILTRAR** dentro de la nota

## Tablas (ej. pares / P/N / fluidos)
| Elemento | Referencia / Valor |
| --- | --- |
| Par tuerca rueda | ` + "`AMM 32-41-11`" + ` |
| Fluido hidráulico | ` + "`Type IV Phosphate Ester`" + ` |
| Presión neumáticos | ` + "`Daily / Transit`" + ` |

## Bloque de código / texto preformateado
` + "```" + `
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
` + "```" + `

---
**Tip:** En el editor puedes usar la barra rápida (` + "`B I H • ☑ </> > ▦ 🔗`" + `), el botón **` + "`?`" + `** para ver la chuleta y **VISTA PREVIA** antes de guardar.`,
		}

	default:
		return welcomeNoteTemplate{
			Title: "Markdown & Notes Quick Guide",
			Body: `Welcome to **Notes & Ref**! This starter note shows how to format technical notes with **Markdown**.
Click **EDIT** to inspect the raw syntax, or **delete** this note anytime once you're familiar with it.

## Text Formatting
- **Bold**: ` + "`**text**`" + ` · *Italic*: ` + "`*text*`" + ` · ~~Strikethrough~~: ` + "`~~text~~`" + `
- Inline code for references & P/Ns: ` + "`AMM 32-41-11`" + ` · ` + "`P/N MS28775-012`" + `
- Clickable link: ` + "`[EASA](https://www.easa.europa.eu)`" + ` · Link to another note: ` + "`[[Note Title]]`" + ` or ` + "`🔗`" + ` button

## Callouts & Cautions
> CAUTION: Start a line with ` + "`>`" + ` to highlight safety cautions, reminders, or shift handover notes.

## Interactive Checklists
Checklists written with ` + "`- [ ]`" + ` can be **ticked directly** while reading and auto-save instantly:
- [x] Open this note and inspect the rendered formatting
- [ ] Click this checkbox to test interactive checklists
- [ ] Press ` + "`Ctrl+F`" + ` (or the magnifying glass above) and try **FILTER** to narrow down rows inside a note

## Tables (e.g. torques / P/Ns / fluids)
| Item | Reference / Value |
| --- | --- |
| Wheel Nut Torque | ` + "`AMM 32-41-11`" + ` |
| Hydraulic Fluid | ` + "`Type IV Phosphate Ester`" + ` |
| Tire Pressure Check | ` + "`Daily / Transit`" + ` |

## Code / Preformatted Block
` + "```" + `
ATA 32 - LANDING GEAR
TOOLING: Torque Wrench 100-500 Nm (check calibration date)
` + "```" + `

---
**Tip:** In the editor, use the quick toolbar (` + "`B I H • ☑ </> > ▦ 🔗`" + `), click **` + "`?`" + `** for the inline cheatsheet, and switch to **PREVIEW** before saving.`,
		}
	}
}

// seedWelcomeMarkdownNote creates a starter Markdown guide note in Notes & Ref
// for newly created non-demo users. It is best-effort and never blocks user creation.
func seedWelcomeMarkdownNote(exec sqlExecer, userID int64, lang string) {
	if exec == nil || userID <= 0 {
		return
	}
	tpl := welcomeMarkdownNote(lang)
	_, err := exec.Exec(`
		INSERT INTO user_notes (user_id, org_id, kind, title, body, reference_code, pinned)
		VALUES (?, NULL, 'REF', ?, ?, 'MARKDOWN', 0)`,
		userID, tpl.Title, tpl.Body,
	)
	if err != nil {
		log.Printf("auth: seed welcome markdown note for user %d: %v", userID, err)
	}
}
