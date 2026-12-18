import { Building2, Church, Factory, House, Search, Store, Trash2, TriangleAlert } from 'lucide-react'

export function Status({ value }) {
  const className = value === 'Approved' || value === 'Active' || value === 'Registered' || value === 'Allowed' ? 'approved' : value === 'Pending' ? 'pending' : value === 'Denied' || value === 'Rejected' ? 'denied' : 'draft'
  return <span className={`status-badge ${className}`}><span />{value}</span>
}

export function Empty() {
  return <div className="empty-state"><Search size={27} /><p>No matching records found</p><span>Try changing your search or filter.</span></div>
}

export function PropertyTable({ items, onDelete, compact = false, buildingsById = {}, onAssignBuilding }) {
  if (!items.length) return <Empty />
  return <div className="table-scroll"><table><thead><tr><th>PROPERTY</th><th>BUILDING</th><th>ZONE</th><th>TYPE</th><th>OWNER / LANDLORD</th><th>OCCUPANTS</th><th>STATUS</th>{!compact && <th>ACTION</th>}</tr></thead><tbody>{items.map(p => {
    const building = p.buildingId ? buildingsById[p.buildingId] : null
    return <tr key={p.id}>
      <td><div className="property-cell"><div className="property-icon">{p.type === 'Shop' ? <Store size={17} /> : p.type === 'Church' ? <Church size={17} /> : p.type === 'Factory' ? <Factory size={17} /> : <House size={17} />}</div><div><strong>{p.address}</strong><span>{p.code}{p.unitLabel ? ` · ${p.unitLabel}` : ''}</span></div></div></td>
      <td>{p.buildingId
        ? <div className="building-cell"><Building2 size={14} /><div><strong>{building?.code || 'Building'}</strong><span>{building ? [building.physicalHouseNumber, building.street].filter(Boolean).join(' ') : ''}</span></div>{!compact && onAssignBuilding && <button type="button" className="text-button tiny" onClick={() => onAssignBuilding(p)}>Change</button>}</div>
        : <div className="building-missing"><span><TriangleAlert size={13} /> No building</span>{!compact && onAssignBuilding && <button type="button" className="text-button tiny" onClick={() => onAssignBuilding(p)}>Assign</button>}</div>}</td>
      <td>{p.zone}</td><td>{p.type}</td><td>{p.owner}</td><td>{p.residents}</td><td><Status value={p.status} /></td>
      {!compact && <td><button className="icon-button small-icon" aria-label="Delete property" onClick={() => onDelete(p.id)}><Trash2 size={16} /></button></td>}
    </tr>
  })}</tbody></table></div>
}
