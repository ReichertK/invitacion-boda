import { useEffect, useMemo, useState } from 'react'
import {
  doc,
  onSnapshot,
  runTransaction,
  updateDoc,
  type DocumentData,
} from 'firebase/firestore'
import { AlertCircle, Check, ClipboardCheck, Clock, Loader2 } from 'lucide-react'
import { db } from '@/lib/firebase'
import { guests } from '@/data/guests'

interface ItemDefinition {
  id: string
  label: string
  perGuest?: boolean
  initialQuantity?: number
  unit: string
}

interface BlockDefinition {
  id: string
  title: string
  time: string
  description: string
  items: ItemDefinition[]
}

interface ChecklistItem {
  quantity: number
  responsible: string
  done: boolean
}

interface ChecklistData {
  blocks: Record<string, { time: string }>
  items: Record<string, ChecklistItem>
  notes: string
}

const invitedSeats = Object.values(guests).reduce((total, guest) => total + guest.passes, 0)

const blocks: BlockDefinition[] = [
  {
    id: 'entry',
    title: 'Recepción e ingreso',
    time: '11:00–11:30',
    description: 'Entregar a cada invitado una llave identificada con su nombre y número.',
    items: [{ id: 'keys', label: 'Llaves con nombre y número', perGuest: true, unit: 'unidades' }],
  },
  {
    id: 'ceremony',
    title: 'Ceremonia',
    time: '12:00–13:00 aprox.',
    description:
      'Orden: Kevin con su mamá, las 6 damas de honor, Carolina con su papá y Ati con los anillos. Votos propios, sin oficiante.',
    items: [
      { id: 'welcome-cards', label: 'Papeles de bienvenida', perGuest: true, unit: 'unidades' },
      { id: 'tissues', label: 'Servilletas para lágrimas', perGuest: true, unit: 'unidades' },
      { id: 'fans', label: 'Abanicos', perGuest: true, unit: 'unidades' },
      { id: 'bridesmaids-gifts', label: 'Regalos para las damas de honor', initialQuantity: 6, unit: 'regalos' },
      { id: 'godparents-gifts', label: 'Regalos para los padrinos', initialQuantity: 2, unit: 'regalos' },
    ],
  },
  {
    id: 'banquet',
    title: 'Banquete y sobremesa',
    time: '13:00–16:00 aprox.',
    description:
      'Al terminar la ceremonia, cada invitado que quiera puede cambiarse por su cuenta. Durante la sobremesa, organizar juegos y sorteos con los números de las llaves.',
    items: [{ id: 'raffle-prizes', label: 'Premios y dinámica de sorteos', initialQuantity: 1, unit: 'preparación' }],
  },
  {
    id: 'carnival',
    title: 'Carnaval carioca y barra',
    time: '16:00 aprox.',
    description:
      'Abrir la barra, entregar vasos y bolsitas de carnaval. Durante el carnaval, organizar el juego de las cintitas y el anillo premio.',
    items: [
      { id: 'wedding-cups', label: 'Vasos personalizados', perGuest: true, unit: 'unidades' },
      { id: 'carnival-bags', label: 'Bolsitas de carnaval carioca', perGuest: true, unit: 'bolsitas' },
      { id: 'ribbon-ring', label: 'Anillo premio para el juego de las cintitas', initialQuantity: 1, unit: 'premio' },
    ],
  },
  {
    id: 'outdoors',
    title: 'Cancha, pileta y ramo',
    time: '16:00–18:00 aprox.',
    description: 'Habilitar la cancha y la pileta; coordinar el lanzamiento del ramo en el sector de la pileta.',
    items: [
      { id: 'sunglasses', label: 'Lentes de sol', perGuest: true, unit: 'pares' },
      { id: 'necklaces', label: 'Collares', perGuest: true, unit: 'unidades' },
      { id: 'pool-noodles', label: 'Flota-flota', perGuest: true, unit: 'unidades' },
      { id: 'bouquet', label: 'Ramo para el lanzamiento', initialQuantity: 1, unit: 'ramo' },
    ],
  },
  {
    id: 'dessert',
    title: 'Mesa dulce y despedida',
    time: '18:00–18:30 aprox.',
    description: 'Dejar cartas disponibles para los mensajes y entregar un souvenir a cada invitado al retirarse.',
    items: [
      { id: 'guest-cards', label: 'Cartas para firmar y dejar mensajes', perGuest: true, unit: 'unidades' },
      { id: 'souvenirs', label: 'Souvenirs de despedida', perGuest: true, unit: 'unidades' },
    ],
  },
]

function createInitialChecklist(): ChecklistData {
  const initial: ChecklistData = { blocks: {}, items: {}, notes: '' }
  for (const block of blocks) {
    initial.blocks[block.id] = { time: block.time }
    for (const item of block.items) {
      initial.items[item.id] = {
        quantity: item.perGuest ? invitedSeats : (item.initialQuantity ?? 0),
        responsible: '',
        done: false,
      }
    }
  }
  return initial
}

function mergeChecklist(saved: DocumentData | undefined): ChecklistData {
  const merged = createInitialChecklist()
  if (!saved) return merged
  if (typeof saved.notes === 'string') merged.notes = saved.notes

  for (const block of blocks) {
    const savedTime = saved.blocks?.[block.id]?.time
    if (typeof savedTime === 'string') merged.blocks[block.id].time = savedTime

    for (const item of block.items) {
      const savedItem = saved.items?.[item.id]
      if (!savedItem) continue
      if (Number.isInteger(savedItem.quantity) && savedItem.quantity >= 0) {
        merged.items[item.id].quantity = savedItem.quantity
      }
      if (typeof savedItem.responsible === 'string') {
        merged.items[item.id].responsible = savedItem.responsible
      }
      if (typeof savedItem.done === 'boolean') merged.items[item.id].done = savedItem.done
    }
  }

  return merged
}

const checklistRef = doc(db, 'weddingChecklist', 'wedding-day')

export default function WeddingChecklist() {
  const [checklist, setChecklist] = useState<ChecklistData>(createInitialChecklist)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let unsubscribe: (() => void) | undefined

    async function initialize() {
      try {
        await runTransaction(db, async (transaction) => {
          const snapshot = await transaction.get(checklistRef)
          if (!snapshot.exists()) transaction.set(checklistRef, createInitialChecklist())
        })

        if (!active) return
        unsubscribe = onSnapshot(
          checklistRef,
          (snapshot) => {
            setChecklist(mergeChecklist(snapshot.data()))
            setLoading(false)
            setError('')
          },
          () => {
            setLoading(false)
            setError('No se pudo cargar la checklist. Revisá la conexión y las reglas de Firestore.')
          },
        )
      } catch {
        if (!active) return
        setLoading(false)
        setError('No se pudo iniciar la checklist. Revisá la conexión y las reglas de Firestore.')
      }
    }

    void initialize()
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  const progress = useMemo(() => {
    const allItems = blocks.flatMap((block) => block.items)
    const completed = allItems.filter((item) => checklist.items[item.id]?.done).length
    return { completed, total: allItems.length }
  }, [checklist])

  async function saveField(field: string, value: string | number | boolean) {
    setSaving(true)
    setError('')
    try {
      await updateDoc(checklistRef, field, value)
    } catch {
      setError('No se pudo guardar el cambio. Revisá la conexión y las reglas de Firestore.')
    } finally {
      setSaving(false)
    }
  }

  function updateItem(itemId: string, field: keyof ChecklistItem, value: string | number | boolean) {
    setChecklist((current) => ({
      ...current,
      items: {
        ...current.items,
        [itemId]: { ...current.items[itemId], [field]: value },
      },
    }))
  }

  return (
    <section className="mt-10 border-t border-metal/30 pt-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-heading flex items-center gap-2 text-2xl text-primary">
            <ClipboardCheck className="size-5" strokeWidth={1.5} />
            Checklist de organización
          </h2>
          <p className="font-serif mt-1 text-sm text-muted-foreground">
            Para preparar todo antes del casamiento. Las cantidades por invitado cuentan los lugares reservados
            ({invitedSeats}), no el número de invitaciones; ajustalas según las confirmaciones y el stock real.
          </p>
        </div>
        <p className="font-heading text-xs uppercase tracking-widest text-metal">
          {progress.completed} / {progress.total} tareas listas
        </p>
      </div>

      {error && (
        <p role="alert" className="mt-4 flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-7 animate-spin text-primary" />
        </div>
      ) : (
        <div className="mt-6 flex flex-col gap-5">
          {blocks.map((block) => {
            const completed = block.items.filter((item) => checklist.items[item.id]?.done).length
            return (
              <article
                key={block.id}
                className="rounded-md border border-metal/30 bg-card/60 px-5 py-5 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-heading text-lg text-foreground">{block.title}</h3>
                    <p className="font-serif mt-1 max-w-3xl text-sm text-muted-foreground">
                      {block.description}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs uppercase tracking-widest text-metal">
                    <Clock className="size-4" />
                    <span className="sr-only">Horario estimado para {block.title}</span>
                    <input
                      type="text"
                      value={checklist.blocks[block.id]?.time ?? block.time}
                      onChange={(event) =>
                        setChecklist((current) => ({
                          ...current,
                          blocks: {
                            ...current.blocks,
                            [block.id]: { time: event.target.value },
                          },
                        }))
                      }
                      onBlur={(event) => void saveField(`blocks.${block.id}.time`, event.target.value)}
                      className="w-36 rounded-md border border-metal/30 bg-background px-2 py-1.5 text-center text-xs text-foreground outline-none focus-visible:border-primary"
                      aria-label={`Horario estimado para ${block.title}`}
                    />
                  </label>
                </div>

                <p className="mt-4 text-xs uppercase tracking-widest text-metal">
                  {completed} / {block.items.length} tareas listas
                </p>
                <div className="mt-3 flex flex-col gap-3">
                  {block.items.map((item) => {
                    const value = checklist.items[item.id]
                    if (!value) return null
                    return (
                      <div
                        key={item.id}
                        className="grid gap-3 rounded-md border border-metal/20 bg-background/70 p-3 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(9rem,0.8fr)_auto] sm:items-center"
                      >
                        <p className="font-serif text-sm text-foreground">{item.label}</p>
                        <label className="flex flex-col gap-1 text-[0.65rem] uppercase tracking-widest text-metal">
                          Cantidad
                          <input
                            type="number"
                            min="0"
                            value={value.quantity}
                            onChange={(event) =>
                              updateItem(item.id, 'quantity', Number(event.target.value))
                            }
                            onBlur={(event) =>
                              void saveField(`items.${item.id}.quantity`, Number(event.target.value))
                            }
                            className="w-full rounded-md border border-metal/30 bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:border-primary"
                            aria-label={`Cantidad de ${item.label} en ${item.unit}`}
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[0.65rem] uppercase tracking-widest text-metal">
                          Responsable (opcional)
                          <input
                            type="text"
                            value={value.responsible}
                            onChange={(event) =>
                              updateItem(item.id, 'responsible', event.target.value)
                            }
                            onBlur={(event) =>
                              void saveField(`items.${item.id}.responsible`, event.target.value)
                            }
                            placeholder="Asignar"
                            className="w-full rounded-md border border-metal/30 bg-background px-2 py-1.5 text-sm text-foreground outline-none focus-visible:border-primary"
                            aria-label={`Responsable de ${item.label}`}
                          />
                        </label>
                        <label className="flex cursor-pointer items-center gap-2 text-xs uppercase tracking-widest text-metal">
                          <input
                            type="checkbox"
                            checked={value.done}
                            disabled={saving}
                            onChange={(event) => {
                              const done = event.target.checked
                              updateItem(item.id, 'done', done)
                              void saveField(`items.${item.id}.done`, done)
                            }}
                            className="size-4 accent-primary"
                          />
                          <Check className="size-4" />
                          Listo
                        </label>
                      </div>
                    )
                  })}
                </div>
              </article>
            )
          })}
          <article className="rounded-md border border-metal/30 bg-card/60 px-5 py-5 shadow-sm">
            <h3 className="font-heading text-lg text-foreground">Imprevistos, excepciones y pendientes</h3>
            <p className="font-serif mt-1 text-sm text-muted-foreground">
              Anotá faltantes, indicaciones para invitados o cosas para sumar después, como comida, mozos o DJ.
            </p>
            <textarea
              value={checklist.notes}
              onChange={(event) =>
                setChecklist((current) => ({ ...current, notes: event.target.value }))
              }
              onBlur={(event) => void saveField('notes', event.target.value)}
              maxLength={5000}
              rows={5}
              placeholder="Ej.: hay 39 llaves para 40 lugares; no entregar X a tal invitado..."
              className="font-serif mt-4 w-full resize-y rounded-md border border-metal/30 bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:border-primary"
              aria-label="Notas para imprevistos, excepciones y pendientes"
            />
            <p className="mt-1 text-right text-xs text-metal">
              {checklist.notes.length} / 5000 · Se guarda al salir del campo
            </p>
          </article>
        </div>
      )}
    </section>
  )
}
