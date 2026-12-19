import { useMemo, useState } from 'react'
import {
  AlertTriangle, Building2, Car, ChevronDown, DoorOpen, House, LayoutGrid, Phone, Rows3, Store,
  UserRound, Users
} from 'lucide-react'
import { Empty, Status } from './RecordDisplay'
import { formatPhone } from '../lib/phone'
import './BuildingsBoard.css'

function isShop(property) {
  return String(property.type || '').toLowerCase() === 'shop' || /^shop/i.test(property.unitLabel || '')
}

const buildingStatus = { approved: 'Approved', draft: 'Draft', pending_zone: 'Pending', pending_central: 'Pending', rejected: 'Rejected' }
function BuildingStatus({ value }) {
  return <Status value={buildingStatus[String(value).toLowerCase()] || value} />
}

function unitName(property) {
  return property.unitLabel || property.address || property.code
}

// Buildings grouped by street in gate order, each showing who lives where.
export default function BuildingsBoard({ buildings, properties, residents, vehicles, streets, onSubmitForReview }) {
  const [view, setView] = useState('cards')
  const [openId, setOpenId] = useState(null)
  const [onlyAttention, setOnlyAttention] = useState(false)

  const details = useMemo(() => {
    const peopleByCode = {}
    for (const person of residents) {
      if (person.rawStatus === 'rejected') continue
      ;(peopleByCode[person.property] ||= []).push(person)
    }
    const carsByCode = {}
    for (const car of vehicles) (carsByCode[car.property] ||= []).push(car)

    return buildings.map(building => {
      const units = properties
        .filter(property => property.buildingId === building.id)
        .map(property => ({
          ...property,
          shop: isShop(property),
          people: peopleByCode[property.code] || [],
          cars: carsByCode[property.code] || []
        }))
        .sort((a, b) => Number(a.shop) - Number(b.shop) || unitName(a).localeCompare(unitName(b), undefined, { numeric: true }))
      const people = units.flatMap(unit => unit.people)
      const landlord = people.find(person => person.role === 'Landlord' || person.role === 'Shop owner')
      const occupied = units.filter(unit => unit.people.length > 0).length
      const issues = []
      if (!landlord) issues.push('No landlord recorded')
      if (units.length === 0) issues.push('No flats or shops added')
      else if (occupied < units.length) issues.push(`${units.length - occupied} empty unit${units.length - occupied === 1 ? '' : 's'}`)
      if (!['approved'].includes(String(building.status).toLowerCase())) issues.push('Not approved yet')
      return {
        building,
        units,
        landlord,
        people: people.length,
        cars: units.reduce((sum, unit) => sum + unit.cars.length, 0),
        homes: units.filter(unit => !unit.shop).length,
        shops: units.filter(unit => unit.shop).length,
        occupied,
        issues
      }
    })
  }, [buildings, properties, residents, vehicles])

  const totals = useMemo(() => details.reduce((sum, item) => ({
    buildings: sum.buildings + 1,
    homes: sum.homes + item.homes,
    shops: sum.shops + item.shops,
    empty: sum.empty + (item.units.length - item.occupied),
    people: sum.people + item.people,
    cars: sum.cars + item.cars,
    attention: sum.attention + (item.issues.length ? 1 : 0)
  }), { buildings: 0, homes: 0, shops: 0, empty: 0, people: 0, cars: 0, attention: 0 }), [details])

  const groups = useMemo(() => {
    const streetById = Object.fromEntries(streets.map(street => [street.id, street]))
    const map = new Map()
    for (const item of details) {
      if (onlyAttention && item.issues.length === 0) continue
      const key = item.building.streetId || 'none'
      if (!map.has(key)) {
        const street = streetById[key]
        map.set(key, {
          key,
          name: item.building.street,
          zone: item.building.zone,
          order: street?.gate_order ?? 999,
          items: []
        })
      }
      map.get(key).items.push(item)
    }
    const list = [...map.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    list.forEach(group => group.items.sort((a, b) =>
      String(a.building.physicalHouseNumber).localeCompare(String(b.building.physicalHouseNumber), undefined, { numeric: true })))
    return list
  }, [details, streets, onlyAttention])

  const stats = [
    { label: 'Buildings', value: totals.buildings, icon: Building2 },
    { label: 'Homes (flats)', value: totals.homes, icon: House },
    { label: 'Shops', value: totals.shops, icon: Store },
    { label: 'Empty units', value: totals.empty, icon: DoorOpen, warn: totals.empty > 0 },
    { label: 'People', value: totals.people, icon: Users },
    { label: 'Cars', value: totals.cars, icon: Car }
  ]

  return (
    <div className="bb">
      <div className="bb-stats">
        {stats.map(stat => (
          <div key={stat.label} className={`bb-stat ${stat.warn ? 'warn' : ''}`}>
            <stat.icon size={18} />
            <strong>{stat.value}</strong>
            <span>{stat.label}</span>
          </div>
        ))}
      </div>

      <div className="bb-bar">
        <button type="button" className={`bb-attention ${onlyAttention ? 'active' : ''}`} onClick={() => setOnlyAttention(value => !value)} disabled={totals.attention === 0}>
          <AlertTriangle size={15} /> {totals.attention ? `${totals.attention} need${totals.attention === 1 ? 's' : ''} attention` : 'All buildings complete'}
        </button>
        <div className="bb-view" role="group" aria-label="View">
          <button type="button" className={view === 'cards' ? 'active' : ''} onClick={() => setView('cards')}><LayoutGrid size={15} /> Cards</button>
          <button type="button" className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}><Rows3 size={15} /> Table</button>
        </div>
      </div>

      {groups.length === 0 && <section className="panel"><Empty /></section>}

      {view === 'cards' ? groups.map(group => (
        <section key={group.key} className="bb-street">
          <header>
            <span className="bb-street-order">{group.order < 999 ? group.order : '–'}</span>
            <div>
              <h3>{group.name}</h3>
              <small>{group.zone} · {group.items.length} building{group.items.length === 1 ? '' : 's'} · {group.items.reduce((sum, item) => sum + item.people, 0)} people</small>
            </div>
          </header>
          <div className="bb-grid">
            {group.items.map(item => {
              const { building } = item
              const open = openId === building.id
              const percent = item.units.length ? Math.round((item.occupied / item.units.length) * 100) : 0
              return (
                <article key={building.id} className={`bb-card ${open ? 'open' : ''}`}>
                  <button type="button" className="bb-card-main" onClick={() => setOpenId(open ? null : building.id)} aria-expanded={open}>
                    <div className="bb-card-top">
                      <span className="bb-number">{building.physicalHouseNumber ? `No. ${building.physicalHouseNumber}` : 'No number'}</span>
                      <BuildingStatus value={building.status} />
                    </div>
                    <h4>{building.name || `${building.physicalHouseNumber} ${building.street}`}</h4>
                    <span className="bb-code">{building.code}</span>

                    <div className="bb-landlord">
                      <UserRound size={15} />
                      {item.landlord ? <span><b>{item.landlord.name}</b> · Landlord</span> : <span className="bb-missing">No landlord recorded</span>}
                    </div>

                    <div className="bb-occupancy">
                      <div className="bb-bar-track"><span style={{ width: `${percent}%` }} /></div>
                      <small>{item.units.length ? `${item.occupied} of ${item.units.length} units occupied` : 'No units yet'}</small>
                    </div>

                    <ul className="bb-units">
                      {item.units.map(unit => (
                        <li key={unit.id} className={unit.people.length ? '' : 'empty'}>
                          {unit.shop ? <Store size={14} /> : <House size={14} />}
                          <span className="bb-unit-name">{unitName(unit).replace(/\s*\(.*\)$/, '')}</span>
                          <span className="bb-unit-who">{unit.people.length ? unit.people.map(person => person.name).join(', ') : 'Empty'}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="bb-card-foot">
                      <span><Users size={14} /> {item.people}</span>
                      <span><Car size={14} /> {item.cars}</span>
                      {item.issues.length > 0 && <span className="bb-issue"><AlertTriangle size={14} /> {item.issues[0]}</span>}
                      <ChevronDown size={16} className="bb-chevron" />
                    </div>
                  </button>

                  {open && (
                    <div className="bb-detail">
                      {item.units.length === 0 && <p className="bb-empty">No flats or shops are linked to this building yet. Add them on the Properties page.</p>}
                      {item.units.map(unit => (
                        <div key={unit.id} className="bb-detail-unit">
                          <div className="bb-detail-head">
                            {unit.shop ? <Store size={15} /> : <House size={15} />}
                            <strong>{unitName(unit)}</strong>
                            <span className="code-cell">{unit.code}</span>
                          </div>
                          {unit.people.length === 0 ? <p className="bb-empty">Nobody recorded here.</p> : (
                            <ul>
                              {unit.people.map(person => (
                                <li key={person.id}>
                                  <span><b>{person.name}</b> · {unit.shop && person.role === 'Tenant' ? 'Shop tenant' : person.role}</span>
                                  {person.phone && <a href={`tel:${person.phone}`}><Phone size={13} /> {formatPhone(person.phone)}</a>}
                                  <Status value={person.status} />
                                </li>
                              ))}
                            </ul>
                          )}
                          {unit.cars.length > 0 && (
                            <div className="bb-plates">
                              {unit.cars.map(car => <span key={car.id} className="plate-chip" title={[car.colour, car.make].filter(Boolean).join(' ')}>{car.plate}</span>)}
                            </div>
                          )}
                        </div>
                      ))}
                      {String(building.status).toLowerCase() === 'draft' && onSubmitForReview && (
                        <button type="button" className="button button-primary" onClick={() => onSubmitForReview(building)}>Submit for review</button>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )) : (
        <section className="panel data-panel">
          <div className="table-scroll">
            <table>
              <thead><tr><th>BUILDING</th><th>STREET</th><th>LANDLORD</th><th>UNITS</th><th>OCCUPIED</th><th>PEOPLE</th><th>CARS</th><th>STATUS</th><th>ACTION</th></tr></thead>
              <tbody>
                {groups.flatMap(group => group.items).map(item => (
                  <tr key={item.building.id}>
                    <td><strong className="cell-main">{item.building.name || `No. ${item.building.physicalHouseNumber}`}</strong><small className="cell-sub code-cell">{item.building.code}</small></td>
                    <td><span className="cell-main">{item.building.physicalHouseNumber} {item.building.street}</span><small className="cell-sub">{item.building.zone}</small></td>
                    <td>{item.landlord?.name || <span className="muted-cell">None</span>}</td>
                    <td>{item.homes} home{item.homes === 1 ? '' : 's'}{item.shops ? `, ${item.shops} shop${item.shops === 1 ? '' : 's'}` : ''}</td>
                    <td>{item.occupied}/{item.units.length}</td>
                    <td>{item.people}</td>
                    <td>{item.cars}</td>
                    <td><BuildingStatus value={item.building.status} /></td>
                    <td>{String(item.building.status).toLowerCase() === 'draft' && onSubmitForReview
                      ? <button type="button" className="button button-secondary" onClick={() => onSubmitForReview(item.building)}>Submit for review</button>
                      : <span className="muted-cell">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
