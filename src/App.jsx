import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutDashboard, House, Users, Car, ShieldCheck,
  ClipboardCheck, Search, Plus, Menu, X, ChevronDown,
  MapPin, Building2, UserRound, Clock, Download, Filter,
  CheckCircle2, AlertCircle, LogOut,
  ArrowUpRight, Activity, KeyRound, Eye
} from 'lucide-react'
import './App.css'
import './theme.css'
import { supabase } from './lib/supabase'
import { useProfile } from './lib/profile'
import { formatPhone, normalizePhone } from './lib/phone'
import { Empty, PropertyTable, Status } from './components/RecordDisplay'
import MadeBy from './components/MadeBy'
import NotificationBell from './components/NotificationBell'
import { forgetThisDevice } from './lib/push'
import { clearOfflineData } from './lib/offlineGate'
import { logVisit } from './lib/siteVisits'

// Only central admins open this page, so load it on demand.
const CensusCampaigns = lazy(() => import('./components/CensusCampaigns'))
const AccessCodeModal = lazy(() => import('./components/AccessCodeModal'))
const AccessLogs = lazy(() => import('./components/AccessLogs'))
const SiteVisits = lazy(() => import('./components/SiteVisits'))
const GateCheck = lazy(() => import('./components/GateCheck'))
const CensusReviewQueue = lazy(() => import('./components/CensusReviewQueue'))

const pageLoading = <div className="empty-state"><p>Loading…</p></div>

const zones = ['All Zones', 'Zone A', 'Zone B', 'Zone C', 'Zone D']

// Which pages each role can open. Central admins can open every page.
const rolePages = {
  zone_admin: ['Dashboard', 'Properties', 'Buildings', 'Residents', 'Households', 'Vehicles', 'Street Management', 'Staff & Security', 'Approvals', 'Access Logs'],
  census_officer: ['Dashboard', 'Properties', 'Buildings', 'Residents', 'Households', 'Vehicles'],
  security_officer: ['Dashboard']
}

function canOpenPage(role, pageId) {
  if (role === 'central_admin') return true
  return (rolePages[role] || ['Dashboard']).includes(pageId)
}

const navGroups = [
  { label: 'OVERVIEW', items: [{ id: 'Dashboard', icon: LayoutDashboard }, { id: 'Properties', icon: House }, { id: 'Buildings', icon: Building2 }, { id: 'Residents', icon: Users }, { id: 'Households', icon: Users }, { id: 'Vehicles', icon: Car }] },
  { label: 'MANAGEMENT', items: [{ id: 'Street Management', icon: Building2 }, { id: 'Census Campaigns', icon: ClipboardCheck }, { id: 'Staff & Security', icon: ShieldCheck }, { id: 'Approvals', icon: ClipboardCheck }, { id: 'Access Logs', icon: Activity }] },
]

// "12 Alade Street", or "Flat 2, 12 Alade Street" for a unit inside it.
function buildingAddress(building, unitLabel) {
  if (!building) return ''
  const street = [building.physicalHouseNumber, building.street].filter(Boolean).join(' ')
  return [unitLabel?.trim(), street].filter(Boolean).join(', ')
}

function buildingLabel(building) {
  const place = [building.physicalHouseNumber && `No. ${building.physicalHouseNumber}`, building.street].filter(Boolean).join(' ')
  const name = building.name ? ` (${building.name})` : ''
  const status = building.status === 'approved' ? '' : ` · ${building.status.replace('_', ' ')}`
  return `${building.code} — ${place}${name}${status}`
}

function App() {
  const [requestedPage, setPage] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('page')
        || sessionStorage.getItem('irepo-current-page') || 'Dashboard'
    } catch {
      return 'Dashboard'
    }
  })
  const [mobileMenu, setMobileMenu] = useState(false)
  const menuSwipe = useRef(null)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const [zone, setZone] = useState('All Zones')
  const [search, setSearch] = useState('')
  const [properties, setProperties] = useState([])
  const [residents, setResidents] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [households, setHouseholds] = useState([])
  const [cloudHouseholdsLoaded, setCloudHouseholdsLoaded] = useState(false)
  const [cloudHouseholdError, setCloudHouseholdError] = useState('')
  const [buildings, setBuildings] = useState([])
  const [cloudBuildingsLoaded, setCloudBuildingsLoaded] = useState(false)
  const [cloudBuildingError, setCloudBuildingError] = useState('')
  const [cloudBuildingsRefresh, setCloudBuildingsRefresh] = useState(0)
  const [buildingApprovalItems, setBuildingApprovalItems] = useState([])
  const [buildingApprovalLoading, setBuildingApprovalLoading] = useState(false)
  const [buildingApprovalError, setBuildingApprovalError] = useState('')

  const [staff, setStaff] = useState([])
  const [staffRoleFilter, setStaffRoleFilter] = useState('All Roles')
  const [staffZoneFilter, setStaffZoneFilter] = useState('All Zones')
  const profile = useProfile()
  const currentRole = profile?.role || ''
  const currentFullName = profile?.full_name || ''
  const currentZoneId = profile?.zone_id || null
  const [availableZones, setAvailableZones] = useState([])
  const [availableStreets, setAvailableStreets] = useState([])
  const [streetMoves, setStreetMoves] = useState({})
  const [streetMoving, setStreetMoving] = useState('')
  const [censusSettings, setCensusSettings] = useState([])
  const [selectedStreetByZone, setSelectedStreetByZone] = useState({})
  const [censusSettingsLoading, setCensusSettingsLoading] = useState(false)
  const [censusSettingsError, setCensusSettingsError] = useState('')
  const [streetActionLoading, setStreetActionLoading] = useState(false)
  const [modal, setModal] = useState('')
  const [notice, setNotice] = useState('')
  const [securityCredentials, setSecurityCredentials] = useState(null)
  const [phoneEdit, setPhoneEdit] = useState(null)
  const [buildingAssign, setBuildingAssign] = useState(null)
  const [staffActionBusy, setStaffActionBusy] = useState('')
  const [accessCodeResident, setAccessCodeResident] = useState(null)
  const [form, setForm] = useState({})
  const [, setCloudPropertiesLoaded] = useState(false)
  const [cloudPropertyError, setCloudPropertyError] = useState('')
  const [, setCloudPropertyCount] = useState(null)
  const [, setCloudResidentsLoaded] = useState(false)
  const [cloudResidentError, setCloudResidentError] = useState('')
  const [, setCloudVehiclesLoaded] = useState(false)
  const [cloudVehicleError, setCloudVehicleError] = useState('')

  // Fall back to the dashboard if the role cannot open the requested page.
  const [isSiteOwner, setIsSiteOwner] = useState(false)
  const page = canOpenPage(currentRole, requestedPage) && (requestedPage !== 'Site Visits' || isSiteOwner) ? requestedPage : 'Dashboard'

  useEffect(() => {
    if (currentRole !== 'central_admin' || !supabase) return
    let cancelled = false
    supabase.rpc('am_site_owner').then(({ data }) => { if (!cancelled) setIsSiteOwner(data === true) }, () => {})
    return () => { cancelled = true }
  }, [currentRole])

  useEffect(() => {
    if (currentRole) logVisit('page', currentRole === 'security_officer' ? 'Gate Check' : page)
  }, [page, currentRole])
  const isAdmin = ['central_admin', 'zone_admin'].includes(currentRole)
  const canEditCensus = ['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)
  const isSecurity = currentRole === 'security_officer'
  const canViewStaff = Boolean(supabase) && (
    currentRole === 'central_admin' ||
    (currentRole === 'zone_admin' && Boolean(currentZoneId))
  )
  const canManageAccessCodes = Boolean(supabase) &&
    ['central_admin', 'zone_admin'].includes(currentRole)
  const canReviewBuildings = Boolean(supabase) &&
    ['central_admin', 'zone_admin'].includes(currentRole)

  useEffect(() => {
    if (!currentRole) return

    try {
      sessionStorage.setItem('irepo-current-page', page)
    } catch {
      // Page restoration is optional if browser storage is unavailable.
    }
  }, [currentRole, page])


  useEffect(() => {
    if (!supabase) return

    let cancelled = false

    async function loadCensusSettings() {
      setCensusSettingsLoading(true)
      setCensusSettingsError('')

      const { data, error } = await supabase
        .from('zone_census_settings')
        .select('zone_id, active_street_id, street_status, updated_at')

      if (cancelled) return

      if (error) {
        console.error('Could not load census settings:', error.message)
        setCensusSettingsError(error.message)
        setCensusSettings([])
      } else {
        setCensusSettings(data || [])
      }

      setCensusSettingsLoading(false)
    }

    loadCensusSettings()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!supabase) return

    let cancelled = false

    async function loadAvailableStreets() {
      const { data, error } = await supabase
        .from('streets')
        .select('id, zone_id, street_name, street_code, street_number, gate_order')
        .order('street_number')

      if (cancelled) return

      if (error) {
        console.error('Could not load streets:', error.message)
        setAvailableStreets([])
        return
      }

      setAvailableStreets(data || [])
    }

    loadAvailableStreets()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!supabase) return

    let cancelled = false

    async function loadAvailableZones() {
      const { data, error } = await supabase
        .from('zones')
        .select('id, name')
        .order('name', { ascending: true })

      if (cancelled) return

      if (error) {
        console.error('Could not load estate zones:', error.message)
        setAvailableZones([])
        return
      }

      setAvailableZones(data || [])
    }

    loadAvailableZones()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!canViewStaff) return

    let cancelled = false

    async function loadCloudStaff() {
      const { data: authData, error: authError } = await supabase.auth.getUser()

      if (cancelled) return
      if (authError || !authData.user) {
        setStaff([])
        return
      }

      const { data: caller, error: callerError } = await supabase
        .from('profiles')
        .select('role, active, zone_id')
        .eq('id', authData.user.id)
        .single()

      if (
        cancelled ||
        callerError ||
        !caller ||
        caller.active !== true ||
        !['central_admin', 'zone_admin'].includes(caller.role)
      ) {
        setStaff([])
        return
      }

      let staffQuery = supabase
        .from('profiles')
        .select('id, full_name, phone, role, active, zone_id, created_by_zone_id, username, security_rank, created_at')
        .in('role', ['zone_admin', 'census_officer', 'security_officer'])
        .eq('active', true)
        .order('created_at', { ascending: false })

      if (caller.role === 'zone_admin') {
        staffQuery = staffQuery.or(
          `zone_id.eq.${caller.zone_id},and(role.eq.security_officer,created_by_zone_id.eq.${caller.zone_id})`
        )
      }

      const { data: profiles, error: staffError } = await staffQuery

      if (cancelled) return
      if (staffError) {
        console.error('Could not load staff from Supabase:', staffError.message)
        setStaff([])
        return
      }

      const { data: zoneRows, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')

      if (cancelled) return
      if (zoneError) {
        console.error('Could not load staff zone names:', zoneError.message)
        setStaff([])
        return
      }

      const { data: directoryRows, error: directoryError } = await supabase
        .from('staff_directory')
        .select('id, full_name, phone, role, active, zone_id, created_at')
        .order('created_at', { ascending: false })

      if (cancelled) return
      if (directoryError) {
        // Existing account staff remain visible if the migration has not been applied yet.
        console.warn('Staff directory records are not available yet:', directoryError.message)
      }

      const zoneNames = new Map((zoneRows || []).map(item => [item.id, item.name]))
      const roleLabels = {
        zone_admin: 'Zone Admin',
        census_officer: 'Census Officer',
        security_officer: 'Security Officer'
      }

      const accountStaff = (profiles || []).map(profile => ({
        id: profile.id,
        name: profile.full_name,
        username: profile.username || '',
        role: profile.role === 'security_officer' && profile.security_rank === 'chief'
          ? 'Chief Security Officer'
          : roleLabels[profile.role] || profile.role,
        zone: profile.role === 'security_officer'
          ? 'Estate-wide'
          : (zoneNames.get(profile.zone_id) || 'Unassigned'),
        phone: profile.phone ? formatPhone(profile.phone) : '',
        status: profile.active ? 'Active' : 'Inactive',
        hasAccount: true,
        createdAt: profile.created_at
      }))

      const recordOnlyStaff = (directoryRows || []).map(record => ({
        id: record.id,
        name: record.full_name,
        role: `${roleLabels[record.role] || record.role} · Record only`,
        zone: zoneNames.get(record.zone_id) || 'Unassigned',
        phone: record.phone || '',
        status: record.active ? 'Active' : 'Inactive',
        createdAt: record.created_at
      }))

      setStaff(
        [...accountStaff, ...recordOnlyStaff]
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
          .map(record => {
            const visible = { ...record }
            delete visible.createdAt
            return visible
          })
      )
    }

    loadCloudStaff()

    return () => {
      cancelled = true
    }
  }, [canViewStaff, currentRole, currentZoneId])

  useEffect(() => {
    let cancelled = false

    async function loadCloudHouseholds() {
      if (!['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)) {
        setHouseholds([])
        setCloudHouseholdError('')
        setCloudHouseholdsLoaded(true)
        return
      }

      if (!supabase) {
        setCloudHouseholdError('Supabase configuration is missing.')
        setCloudHouseholdsLoaded(true)
        return
      }

      const { data, error } = await supabase
        .from('households')
        .select('id, zone_id, property_id, household_code, occupancy_type, household_size, notes, status, created_at')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (error) {
        console.error('Could not load households from Supabase:', error.message)
        setHouseholds([])
        setCloudHouseholdError(error.message)
        setCloudHouseholdsLoaded(true)
        return
      }

      if (!data || data.length === 0) {
        setHouseholds([])
        setCloudHouseholdError('')
        setCloudHouseholdsLoaded(true)
        return
      }

      const { data: propertyRows, error: propertyError } = await supabase
        .from('properties')
        .select('id, property_code, address')

      if (cancelled) return

      if (propertyError) {
        setHouseholds([])
        setCloudHouseholdError(propertyError.message)
        setCloudHouseholdsLoaded(true)
        return
      }

      const { data: zoneRows, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')

      if (cancelled) return

      if (zoneError) {
        setHouseholds([])
        setCloudHouseholdError(zoneError.message)
        setCloudHouseholdsLoaded(true)
        return
      }

      const propertiesById = Object.fromEntries(
        (propertyRows || []).map(item => [item.id, item])
      )
      const zonesById = Object.fromEntries(
        (zoneRows || []).map(item => [item.id, item.name])
      )

      setHouseholds(data.map(item => {
        const property = propertiesById[item.property_id]
        return {
          id: item.id,
          zoneId: item.zone_id,
          zone: zonesById[item.zone_id] || 'Unknown Zone',
          propertyId: item.property_id,
          property: property?.property_code || 'Unassigned',
          address: property?.address || '',
          code: item.household_code,
          occupancyType: item.occupancy_type,
          size: item.household_size,
          notes: item.notes || '',
          status: item.status,
          createdAt: item.created_at
        }
      }))

      setCloudHouseholdError('')
      setCloudHouseholdsLoaded(true)
    }

    loadCloudHouseholds()

    return () => {
      cancelled = true
    }
  }, [currentRole])


  const approvals = useMemo(() => properties
    .filter(property =>
      ['pending_zone', 'pending_central'].includes(
        String(property.status).toLowerCase()
      )
    )
    .map(property => ({
      ...property,
      title: `${property.type} registration — ${property.address}`,
      subtitle: `${property.code} · ${property.zone}`,
      stage: String(property.status).toLowerCase() === 'pending_zone'
        ? 'Zone administrator review'
        : 'Central estate review',
      kind: 'Property'
    })), [properties])



  useEffect(() => {
    let cancelled = false

    async function loadCloudProperties() {
      if (!['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)) {
        setProperties([])
        setCloudPropertyCount(null)
        setCloudPropertyError('')
        setCloudPropertiesLoaded(true)
        return
      }

      if (!supabase) {
        setCloudPropertyError('Supabase configuration is missing.')
        return
      }

      const { data, error } = await supabase
        .from('properties')
        .select('id, property_code, address, property_name, property_type, status, zone_id, building_id, unit_label')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (error) {
        setCloudPropertyError(error.message)
        return
      }

      if (!data || data.length === 0) {
        setProperties([])
        setCloudPropertyCount(0)
        setCloudPropertiesLoaded(true)
        setCloudPropertyError('')
        return
      }

      const { data: zoneRows, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')

      if (cancelled) return

      if (zoneError) {
        setCloudPropertyError(zoneError.message)
        return
      }

      const zoneNames = Object.fromEntries(
        (zoneRows || []).map(item => [item.id, item.name])
      )

      const liveProperties = data.map(item => ({
        id: item.id,
        zoneId: item.zone_id,
        code: item.property_code,
        address: item.address,
        zone: zoneNames[item.zone_id] || 'Unknown Zone',
        type: item.property_type,
        owner: item.property_name || 'Not recorded',
        status: item.status,
        buildingId: item.building_id || null,
        unitLabel: item.unit_label || '',
        residents: 0
      }))

      setProperties(liveProperties)
      setCloudPropertyCount(liveProperties.length)
      setCloudPropertiesLoaded(true)
      setCloudPropertyError('')
    }

    loadCloudProperties()

    return () => {
      cancelled = true
    }
  }, [currentRole])


  useEffect(() => {
    let cancelled = false

    async function loadCloudResidents() {
      if (!['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)) {
        setResidents([])
        setCloudResidentError('')
        setCloudResidentsLoaded(true)
        return
      }

      if (!supabase) {
        setCloudResidentError('Supabase configuration is missing.')
        return
      }

      const { data, error } = await supabase
        .from('residents')
        .select('id, zone_id, property_id, full_name, phone, resident_type, occupation, employment_status, skills_services, job_opportunities_opt_in, status, person_code, profile_id, created_at')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (error) {
        console.error('Could not load residents from Supabase:', error.message)
        setResidents([])
        setCloudResidentError(error.message)
        return
      }

      const { data: propertyRows, error: propertyError } = await supabase
        .from('properties')
        .select('id, property_code')

      if (cancelled) return

      if (propertyError) {
        console.error('Could not load property codes for residents:', propertyError.message)
        setResidents([])
        setCloudResidentError(propertyError.message)
        return
      }

      const { data: zoneRows, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')

      if (cancelled) return

      if (zoneError) {
        console.error('Could not load zones for residents:', zoneError.message)
        setResidents([])
        setCloudResidentError(zoneError.message)
        return
      }

      const propertyCodes = Object.fromEntries(
        (propertyRows || []).map(item => [item.id, item.property_code])
      )
      const zoneNames = Object.fromEntries(
        (zoneRows || []).map(item => [item.id, item.name])
      )

      const roleLabels = {
        landlord: 'Landlord',
        tenant: 'Tenant',
        owner: 'Shop owner',
        family_member: 'Resident',
        staff: 'Staff',
        other: 'Other'
      }

      const statusLabels = {
        draft: 'Pending',
        pending_zone: 'Pending zone review',
        pending_central: 'Pending central review',
        approved: 'Approved',
        rejected: 'Rejected'
      }

      const liveResidents = (data || []).map(item => ({
        id: item.id,
        zoneId: item.zone_id,
        name: item.full_name,
        property: propertyCodes[item.property_id] || 'Unknown property',
        zone: zoneNames[item.zone_id] || 'Unknown Zone',
        role: roleLabels[item.resident_type] || item.resident_type,
        phone: item.phone || '',
        occupation: item.occupation || '',
        employmentStatus: item.employment_status || '',
        skillsServices: item.skills_services || '',
        jobOpportunitiesOptIn: item.job_opportunities_opt_in ?? false,
        status: statusLabels[item.status] || item.status,
        rawStatus: item.status,
        personCode: item.person_code || '',
        hasPortalAccount: Boolean(item.profile_id)
      }))

      setResidents(liveResidents)
      setCloudResidentsLoaded(true)
      setCloudResidentError('')
    }

    loadCloudResidents()

    return () => {
      cancelled = true
    }
  }, [currentRole])

  useEffect(() => {
    let cancelled = false

    async function loadCloudVehicles() {
      if (!['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)) {
        setVehicles([])
        setCloudVehicleError('')
        setCloudVehiclesLoaded(true)
        return
      }

      if (!supabase) {
        console.error('Supabase is not configured; vehicles cannot be loaded.')
        setCloudVehicleError('Supabase is not configured.')
        return
      }

      const { data: vehicleRows, error: vehicleError } = await supabase
        .from('vehicles')
        .select('id, zone_id, resident_id, plate_number, vehicle_type, make, colour, status, qr_token, created_at')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (vehicleError) {
        console.error('Could not load vehicles from Supabase:', vehicleError.message)
        setVehicles([])
        setCloudVehicleError(vehicleError.message)
        return
      }

      if (!vehicleRows || vehicleRows.length === 0) {
        setVehicles([])
        setCloudVehiclesLoaded(true)
        setCloudVehicleError('')
        return
      }

      const [
        { data: residentRows, error: residentError },
        { data: propertyRows, error: propertyError },
        { data: zoneRows, error: zoneError },
        { data: buildingRows },
        { data: streetRows }
      ] = await Promise.all([
        supabase.from('residents').select('id, full_name, property_id, resident_type'),
        supabase.from('properties').select('id, property_code, address, unit_label, building_id'),
        supabase.from('zones').select('id, name'),
        supabase.from('buildings').select('id, building_code, physical_house_number, building_name, street_id'),
        supabase.from('streets').select('id, street_name')
      ])

      if (cancelled) return

      if (residentError || propertyError || zoneError) {
        console.error(
          'Could not load vehicle owner/property/zone details:',
          residentError?.message || propertyError?.message || zoneError?.message
        )
        setVehicles([])
        const detailsError = residentError?.message || propertyError?.message || zoneError?.message
        setCloudVehicleError(detailsError)
        return
      }

      const residentById = Object.fromEntries(
        (residentRows || []).map(item => [item.id, item])
      )
      const propertyById = Object.fromEntries(
        (propertyRows || []).map(item => [item.id, item])
      )
      const zoneById = Object.fromEntries(
        (zoneRows || []).map(item => [item.id, item.name])
      )
      const streetNameById = Object.fromEntries((streetRows || []).map(item => [item.id, item.street_name]))
      const vehicleBuildingById = Object.fromEntries(
        (buildingRows || []).map(item => [item.id, {
          code: item.building_code,
          physicalHouseNumber: item.physical_house_number,
          street: streetNameById[item.street_id] || '',
          name: item.building_name
        }])
      )
      const ownerRoles = { landlord: 'Landlord', tenant: 'Tenant', owner: 'Shop owner', family_member: 'Resident', staff: 'Staff', other: 'Other' }

      const typeLabels = {
        car: 'Car',
        suv: 'SUV',
        motorcycle: 'Motorcycle',
        van: 'Van',
        bus: 'Bus',
        truck: 'Truck',
        other: 'Other'
      }
      const statusLabels = {
        draft: 'Pending',
        pending_zone: 'Pending zone review',
        pending_central: 'Pending central review',
        approved: 'Registered',
        rejected: 'Rejected',
        active: 'Registered'
      }

      const liveVehicles = vehicleRows.map(item => {
        const resident = residentById[item.resident_id]
        const property = resident
          ? propertyById[resident.property_id]
          : null

        return {
          id: item.id,
          plate: item.plate_number,
          owner: resident?.full_name || 'Owner unavailable',
          ownerRole: ownerRoles[resident?.resident_type] || '',
          property: property?.property_code || 'Property unavailable',
          home: buildingAddress(vehicleBuildingById[property?.building_id], property?.unit_label) || property?.address || '',
          buildingCode: vehicleBuildingById[property?.building_id]?.code || '',
          make: item.make || '',
          colour: item.colour || '',
          zone: zoneById[item.zone_id] || 'Unknown Zone',
          type: typeLabels[String(item.vehicle_type).toLowerCase()] || item.vehicle_type,
          status: statusLabels[String(item.status).toLowerCase()] || item.status,
          rawStatus: item.status,
          zoneId: item.zone_id,
          qrToken: item.qr_token
        }
      })

      setVehicles(liveVehicles)
      setCloudVehiclesLoaded(true)
      setCloudVehicleError('')
    }

    loadCloudVehicles()

    return () => {
      cancelled = true
    }
  }, [currentRole])

  useEffect(() => {
    let cancelled = false

    async function loadCloudBuildings() {
      if (!['central_admin', 'zone_admin', 'census_officer'].includes(currentRole)) {
        setBuildings([])
        setCloudBuildingError('')
        setCloudBuildingsLoaded(true)
        return
      }

      if (!supabase) {
        setCloudBuildingError('Supabase configuration is missing.')
        setCloudBuildingsLoaded(true)
        return
      }

      const { data, error } = await supabase
        .from('buildings')
        .select('id, zone_id, street_id, building_number, building_code, physical_house_number, building_name, notes, status, created_at')
        .order('created_at', { ascending: false })

      if (cancelled) return

      if (error) {
        console.error('Could not load buildings from Supabase:', error.message)
        setBuildings([])
        setCloudBuildingError(error.message)
        setCloudBuildingsLoaded(true)
        return
      }

      const { data: streetRows, error: streetError } = await supabase
        .from('streets')
        .select('id, zone_id, street_name, street_code')

      if (cancelled) return

      if (streetError) {
        setBuildings([])
        setCloudBuildingError(streetError.message)
        setCloudBuildingsLoaded(true)
        return
      }

      const { data: zoneRows, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')

      if (cancelled) return

      if (zoneError) {
        setBuildings([])
        setCloudBuildingError(zoneError.message)
        setCloudBuildingsLoaded(true)
        return
      }

      const streetsById = Object.fromEntries(
        (streetRows || []).map(item => [item.id, item])
      )
      const zonesById = Object.fromEntries(
        (zoneRows || []).map(item => [item.id, item.name])
      )

      setBuildings((data || []).map(item => {
        const street = streetsById[item.street_id]
        return {
          id: item.id,
          zoneId: item.zone_id,
          zone: zonesById[item.zone_id] || 'Unknown Zone',
          streetId: item.street_id,
          street: street?.street_name || 'Unknown Street',
          streetCode: street?.street_code || '',
          number: item.building_number,
          code: item.building_code,
          physicalHouseNumber: item.physical_house_number || '',
          name: item.building_name || '',
          notes: item.notes || '',
          status: item.status,
          createdAt: item.created_at
        }
      }))

      setCloudBuildingError('')
      setCloudBuildingsLoaded(true)
    }

    loadCloudBuildings()

    return () => {
      cancelled = true
    }
  }, [currentRole, cloudBuildingsRefresh])


  useEffect(() => {
    if (page !== 'Approvals') return

    if (!canReviewBuildings) return

    let cancelled = false

    async function loadBuildingApprovalQueue() {
      setBuildingApprovalLoading(true)
      setBuildingApprovalError('')

      const { data: submissions, error: submissionError } = await supabase
        .from('census_submissions')
        .select('id, zone_id, target_id, status, submitted_at')
        .eq('target_type', 'building')
        .in('status', ['pending_zone', 'pending_central'])
        .order('submitted_at', { ascending: false })

      if (cancelled) return

      if (submissionError) {
        console.error('Could not load building submissions:', submissionError.message)
        setBuildingApprovalItems([])
        setBuildingApprovalError(submissionError.message)
        setBuildingApprovalLoading(false)
        return
      }

      const rows = submissions || []
      if (rows.length === 0) {
        setBuildingApprovalItems([])
        setBuildingApprovalLoading(false)
        return
      }

      const { data: approvalRows, error: approvalError } = await supabase
        .from('approvals')
        .select('submission_id, stage, decision')
        .in('submission_id', rows.map(item => item.id))
        .eq('decision', 'pending')

      if (cancelled) return

      if (approvalError) {
        console.error('Could not load building approval stages:', approvalError.message)
        setBuildingApprovalItems([])
        setBuildingApprovalError(approvalError.message)
        setBuildingApprovalLoading(false)
        return
      }

      const pendingStages = new Map(
        (approvalRows || []).map(item => [item.submission_id, item])
      )

      const buildingById = new Map(buildings.map(item => [item.id, item]))

      const queue = rows.flatMap(submission => {
        const building = buildingById.get(submission.target_id)
        const approval = pendingStages.get(submission.id)
        const expectedStage =
          submission.status === 'pending_zone' ? 'zone' : 'central'

        if (!building || !approval || approval.stage !== expectedStage) {
          return []
        }

        return [{
          id: submission.id,
          submissionId: submission.id,
          buildingId: building.id,
          zoneId: submission.zone_id,
          status: submission.status,
          code: building.code,
          title: `Building registration — ${building.code}`,
          subtitle: `${building.streetCode} · ${building.zone}`,
          stage: expectedStage === 'zone'
            ? 'Zone administrator review'
            : 'Central estate review',
          kind: 'Building'
        }]
      })

      if (!cancelled) {
        setBuildingApprovalItems(queue)
        setBuildingApprovalLoading(false)
      }
    }

    loadBuildingApprovalQueue()

    return () => {
      cancelled = true
    }
  }, [page, canReviewBuildings, currentRole, currentZoneId, buildings])

  const buildingsById = useMemo(() => Object.fromEntries(buildings.map(item => [item.id, item])), [buildings])
  const filteredBuildings = useMemo(() => buildings.filter(item =>
    (zone === 'All Zones' || item.zone === zone) &&
    `${item.code} ${item.streetCode} ${item.street} ${item.physicalHouseNumber} ${item.name} ${item.status}`
      .toLowerCase().includes(search.toLowerCase())
  ), [buildings, zone, search])

  const filteredProperties = useMemo(() => properties
    .map(property => ({
      ...property,
      residents: residents.filter(
        resident => resident.property === property.code
      ).length
    }))
    .filter(item =>
      (zone === 'All Zones' || item.zone === zone) &&
      `${item.code} ${item.address} ${item.owner} ${item.type}`.toLowerCase().includes(search.toLowerCase())
    ), [properties, residents, zone, search])

  const filteredResidents = useMemo(() => residents.filter(item =>
    (zone === 'All Zones' || item.zone === zone) &&
    `${item.name} ${item.property} ${item.phone} ${item.role}`.toLowerCase().includes(search.toLowerCase())
  ), [residents, zone, search])

  const filteredVehicles = useMemo(() => vehicles.filter(item =>
    (zone === 'All Zones' || item.zone === zone) &&
    `${item.plate} ${item.plate?.replace(/-/g, "")} ${item.owner} ${item.property} ${item.home} ${item.make} ${item.colour}`.toLowerCase().includes(search.toLowerCase())
  ), [vehicles, zone, search])

  const visibleBuildingApprovals = canReviewBuildings ? buildingApprovalItems : []

  const filteredStaff = useMemo(() => {
    const query = search.trim().toLowerCase()

    return (canViewStaff ? staff : []).filter(member => {
      const matchesSearch = [
        member.name,
        member.role,
        member.zone,
        member.phone,
        member.username,
        member.status
      ].some(value =>
        String(value ?? '').toLowerCase().includes(query)
      )

      const normalizedRole = String(member.role ?? '')
        .split(' · ')[0]
        .trim()

      const matchesRole =
        staffRoleFilter === 'All Roles' ||
        normalizedRole === staffRoleFilter

      const matchesZone =
        staffZoneFilter === 'All Zones' ||
        member.zone === staffZoneFilter

      return matchesSearch && matchesRole && matchesZone
    })
  }, [canViewStaff, staff, search, staffRoleFilter, staffZoneFilter])

  const censusReviewItems = [
    ...residents.map(item => ({ kind: 'residents', key: `r-${item.id}`, id: item.id, zoneId: item.zoneId, zone: item.zone, rawStatus: item.rawStatus, title: item.name, detail: `${item.role} · ${item.property}` })),
    ...households.map(item => ({ kind: 'households', key: `h-${item.id}`, id: item.id, zoneId: item.zoneId, zone: item.zone, rawStatus: item.status, title: item.code, detail: `${item.size} ${item.size === 1 ? 'person' : 'people'} · ${item.property}` })),
    ...vehicles.map(item => ({ kind: 'vehicles', key: `v-${item.id}`, id: item.id, zoneId: item.zoneId, zone: item.zone, rawStatus: item.rawStatus, title: item.plate, detail: `${item.owner} · ${item.property}` }))
  ]

  // After approval a resident with a phone number gets a sign-in account.
  function handleResidentLogin(residentId, result) {
    if (['created', 'reset', 'shared', 'has_account'].includes(result.status)) {
      setResidents(old => old.map(item => item.id === residentId ? { ...item, hasPortalAccount: true } : item))
    }
    if (result.temporary_password) {
      setSecurityCredentials({
        title: 'Resident approved',
        resident: true,
        phone: result.phone,
        temporaryPassword: result.temporary_password,
        fullName: result.full_name
      })
    } else if (result.status === 'shared') {
      notify(`${result.full_name} shares ${result.holder_name}'s phone number, so they share that sign-in.`)
    } else if (result.message) {
      notify(result.message)
    }
  }

  function handleCensusReviewed(kind, id, rawStatus) {
    const label = rawStatus === 'approved' ? 'Approved' : 'Rejected'
    if (kind === 'residents') setResidents(old => old.map(item => item.id === id ? { ...item, rawStatus, status: label } : item))
    if (kind === 'households') setHouseholds(old => old.map(item => item.id === id ? { ...item, status: rawStatus } : item))
    if (kind === 'vehicles') setVehicles(old => old.map(item => item.id === id ? { ...item, rawStatus, status: label } : item))
  }

  function notify(message) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3500)
  }

  async function functionErrorMessage(error, fallback) {
    try {
      const body = await error.context?.json()
      if (body?.error) return body.error
    } catch {
      // No JSON body; use the fallback.
    }
    return error?.message || fallback
  }

  async function moveStreet(street) {
    const targetZone = availableZones.find(item => item.id === streetMoves[street.id])
    if (!targetZone) return notify('Choose the zone to move this street to.')
    const buildingCount = buildings.filter(item => item.streetId === street.id).length
    if (!window.confirm(`Move ${street.street_name} to ${targetZone.name}? Its ${buildingCount} building(s), homes, people, gate passes and visitor codes move with it, and their zone codes are reissued for ${targetZone.name}.`)) return
    setStreetMoving(street.id)
    const { data, error } = await supabase.rpc('move_street_to_zone', { p_street_id: street.id, p_zone_id: targetZone.id })
    setStreetMoving('')
    if (error) return notify(`Street not moved: ${error.message}`)
    notify(`${street.street_name} is now in ${targetZone.name} as ${data}. Refreshing…`)
    window.setTimeout(() => window.location.reload(), 1400)
  }

  async function saveBuildingAssign(event) {
    event.preventDefault()
    if (!buildingAssign?.buildingId) return notify('Choose the building this property is in.')
    setStaffActionBusy(buildingAssign.id)
    const { error } = await supabase.rpc('assign_property_building', {
      p_property_id: buildingAssign.id,
      p_building_id: buildingAssign.buildingId,
      p_unit_label: buildingAssign.unitLabel?.trim() || null
    })
    setStaffActionBusy('')
    if (error) return notify(`Building not saved: ${error.message}`)
    setProperties(old => old.map(item => item.id === buildingAssign.id
      ? { ...item, buildingId: buildingAssign.buildingId, unitLabel: buildingAssign.unitLabel?.trim() || '' }
      : item))
    setBuildingAssign(null)
    notify('Building saved. Residents can now be registered to this property.')
  }

  async function savePhoneEdit(event) {
    event.preventDefault()
    const phone = normalizePhone(phoneEdit?.phone)
    if (!phone) return notify('Enter a valid Nigerian phone number.')
    setStaffActionBusy(phoneEdit.id)
    const { error } = await supabase.rpc('set_account_phone', {
      p_profile_id: phoneEdit.id,
      p_phone: phone
    })
    setStaffActionBusy('')
    if (error) {
      const message = /PHONE_IN_USE|duplicate|unique/i.test(error.message)
        ? 'That phone number already belongs to another account.'
        : error.message
      return notify(`Phone not saved: ${message}`)
    }
    setStaff(old => old.map(item => item.id === phoneEdit.id ? { ...item, phone: formatPhone(phone) } : item))
    setPhoneEdit(null)
    notify('Phone number saved. They now sign in with it.')
  }

  async function resetStaffPassword(member) {
    if (!window.confirm(`Give ${member.name} a new temporary password? Their current password will stop working.`)) return
    setStaffActionBusy(member.id)
    const { data, error } = await supabase.functions.invoke('reset-staff-password', {
      body: { profile_id: member.id }
    })
    setStaffActionBusy('')
    if (error) return notify(`Password not reset: ${await functionErrorMessage(error, 'Request failed.')}`)
    if (!data?.temporary_password) return notify(data?.error || 'No temporary password was returned.')
    setSecurityCredentials({
      title: 'Password reset',
      phone: data.phone,
      temporaryPassword: data.temporary_password,
      fullName: data.full_name || member.name
    })
  }

  async function handleSignOut() {
    if (!supabase) {
      notify('Supabase is not configured.')
      return
    }

    await forgetThisDevice()
    await clearOfflineData()
    const { error } = await supabase.auth.signOut()

    if (error) {
      notify(`Sign out failed: ${error.message}`)
      return
    }

    notify('You have been signed out.')
  }

  async function submitBuildingForReview(item) {
    if (!supabase) {
      return notify('Supabase is not configured.')
    }

    if (String(item.status).toLowerCase() !== 'draft') {
      return notify('Only draft buildings can be submitted for review.')
    }

    const confirmed = window.confirm(
      `Submit ${item.code} — ${item.name || item.physicalHouseNumber || 'Building'} for zone approval?`
    )
    if (!confirmed) return

    const { error } = await supabase.rpc('submit_building_for_review', {
      p_building_id: item.id
    })

    if (error) {
      console.error('Building submission failed:', error.message)
      return notify(`Submission failed: ${error.message}`)
    }

    setBuildings(current => current.map(building =>
      building.id === item.id
        ? { ...building, status: 'pending_zone' }
        : building
    ))
    notify('Building submitted for zone approval.')
  }

  async function refreshCensusSettings() {
    if (!supabase) return
    const { data, error } = await supabase
      .from('zone_census_settings')
      .select('zone_id, active_street_id, street_status, updated_at')

    if (error) {
      setCensusSettingsError(error.message)
      return
    }

    setCensusSettings(data || [])
    setCensusSettingsError('')
  }

  async function handleStreetAction(action, zoneRow) {
    if (!supabase) return notify('Supabase is not configured.')
    if (!['central_admin', 'zone_admin'].includes(currentRole)) {
      return notify('Only an authorised administrator can manage census streets.')
    }
    if (currentRole === 'zone_admin' && currentZoneId !== zoneRow.id) {
      return notify('You can manage streets only in your assigned zone.')
    }

    const selectedStreetId = selectedStreetByZone[zoneRow.id]
    if (action === 'select' && !selectedStreetId) {
      return notify('Select a street first.')
    }

    setStreetActionLoading(true)
    const { error } = action === 'select'
      ? await supabase.rpc('select_active_census_street', {
          p_zone_id: zoneRow.id,
          p_street_id: selectedStreetId,
          p_note: null,
        })
      : await supabase.rpc('complete_active_census_street', {
          p_zone_id: zoneRow.id,
          p_note: null,
        })

    if (error) {
      setStreetActionLoading(false)
      console.error('Street census action failed:', error.message)
      return notify(`Street action failed: ${error.message}`)
    }

    await refreshCensusSettings()
    setStreetActionLoading(false)
    notify(action === 'select'
      ? 'Active census street updated.'
      : 'Street census marked as completed.')
  }

  function openForm(type) {
    const assignedZone = availableZones.find(item => item.id === currentZoneId)
    const isZoneScopedOfficer = ['zone_admin', 'census_officer'].includes(currentRole)

    if (isZoneScopedOfficer && !assignedZone) {
      notify('Your assigned zone is still loading or missing from your staff profile. Please wait and try again.')
      return
    }

    const defaultZone = isZoneScopedOfficer
      ? assignedZone.name
      : (zone === 'All Zones' ? availableZones[0]?.name : zone)
    const formZoneName = isZoneScopedOfficer
      ? defaultZone
      : (zone === 'All Zones' ? (defaultZone || 'Zone A') : zone)
    const formZoneRow = availableZones.find(item => item.name === formZoneName)
    const activeSetting = censusSettings.find(item => item.zone_id === formZoneRow?.id)

    setForm({
      zone: formZoneName,
      status: 'Draft',
      staffType: type === 'Staff member' ? 'record_only' : undefined,
      streetId: activeSetting?.street_status === 'in_progress'
        ? activeSetting.active_street_id
        : ''
    })
    setModal(type)
  }

  // One save at a time: a double click or a slow network must not create the record twice.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)

  async function saveForm(event) {
    event.preventDefault()
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await saveFormRecord()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function saveFormRecord() {
    const selectedZone = form.zone || 'Zone A'

    if (modal === 'Building') {
      if (!supabase) {
        return notify('Supabase is not configured. Building was not saved.')
      }

      const zoneRow = availableZones.find(item => item.name === selectedZone)
      if (!zoneRow) {
        return notify('Could not find the selected zone. Please try again.')
      }

      const activeSetting = censusSettings.find(item => item.zone_id === zoneRow.id)
      if (!activeSetting || activeSetting.street_status !== 'in_progress' || !activeSetting.active_street_id) {
        return notify('Your zone has no active street in progress. Contact your zone administrator.')
      }

      const streetRow = availableStreets.find(
        item => item.id === activeSetting.active_street_id && item.zone_id === zoneRow.id
      )
      if (!streetRow) {
        await refreshCensusSettings()
        return notify('The active street could not be verified. Refresh and try again.')
      }

      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        return notify('Your session could not be verified. Please sign in again.')
      }

      const { data, error } = await supabase.rpc('create_building_draft', {
        p_zone_id: zoneRow.id,
        p_street_id: streetRow.id,
        p_physical_house_number: form.physicalHouseNumber?.trim() || null,
        p_building_name: form.buildingName?.trim() || null,
        p_notes: form.notes?.trim() || null
      })

      if (error) {
        console.error('Building draft save failed:', error.message)
        return notify(`Building was not saved: ${error.message}`)
      }

      setModal('')
      setForm({})
      setCloudBuildingsLoaded(false)
      setCloudBuildingError('')
      setCloudBuildingsRefresh(current => current + 1)
      notify(`Building draft saved successfully. Record ID: ${data}`)
      return
    }

    if (modal === 'Household') {
      if (!supabase) {
        return notify('Supabase is not configured. Household was not saved.')
      }

      if (!form.property) {
        return notify('Select a building or property.')
      }

      const size = Number(form.size)
      if (!Number.isInteger(size) || size < 1) {
        return notify('Household size must be a whole number of at least 1.')
      }

      const { data: zoneRow, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')
        .eq('name', selectedZone)
        .single()

      if (zoneError || !zoneRow) {
        return notify('Could not find the selected zone in Supabase.')
      }

      const { data: propertyRow, error: propertyError } = await supabase
        .from('properties')
        .select('id, property_code, address, zone_id')
        .eq('id', form.property)
        .eq('zone_id', zoneRow.id)
        .single()

      if (propertyError || !propertyRow) {
        return notify('The selected property could not be found in this zone.')
      }

      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        return notify('Your session could not be verified. Please sign in again.')
      }

      const allowedOccupancyTypes = [
        'owner_occupied', 'tenant_occupied', 'mixed', 'vacant'
      ]
      const occupancyType = form.occupancyType || 'owner_occupied'

      if (!allowedOccupancyTypes.includes(occupancyType)) {
        return notify('Choose a valid occupancy type.')
      }

      const { data: savedHousehold, error: saveError } = await supabase
        .from('households')
        .insert({
          zone_id: zoneRow.id,
          property_id: propertyRow.id,
          occupancy_type: occupancyType,
          household_size: size,
          notes: form.notes?.trim() || null,
          status: 'draft',
          created_by: userData.user.id
        })
        .select('id, zone_id, property_id, household_code, occupancy_type, household_size, notes, status, created_at')
        .single()

      if (saveError || !savedHousehold) {
        console.error('Household save failed:', saveError)
        return notify(`Household was not saved: ${saveError?.message || 'No record returned'}`)
      }

      setHouseholds(old => [{
        id: savedHousehold.id,
        zoneId: savedHousehold.zone_id,
        zone: zoneRow.name,
        propertyId: savedHousehold.property_id,
        property: propertyRow.property_code,
        address: propertyRow.address || '',
        code: savedHousehold.household_code,
        occupancyType: savedHousehold.occupancy_type,
        size: savedHousehold.household_size,
        notes: savedHousehold.notes || '',
        status: savedHousehold.status,
        createdAt: savedHousehold.created_at
      }, ...old])

      setCloudHouseholdError('')
      setCloudHouseholdsLoaded(true)
      setModal('')
      setForm({})
      notify('Household saved to Supabase as a draft.')
      return
    }

    if (modal === 'Property') {
      const propertyBuilding = buildings.find(item => item.id === form.buildingId)
      if (!propertyBuilding) {
        return notify('Choose the building this property is in.')
      }
      if (!form.owner?.trim()) {
        return notify('Enter the landlord or registered owner.')
      }
      const propertyAddress = buildingAddress(propertyBuilding, form.unitLabel)

      if (!supabase) {
        return notify('Supabase is not configured. Property was not saved.')
      }

      const { data: zoneRow, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')
        .eq('name', selectedZone)
        .single()

      if (zoneError || !zoneRow) {
        return notify(`Could not find ${selectedZone} in Supabase: ${zoneError?.message || 'Zone not found'}`)
      }

      const typeMap = {
        'Residential': 'residential',
        'Shop': 'shop',
        'Church': 'church',
        'Factory': 'factory',
        'Mixed-use': 'mixed_use',
        'Mixed Use': 'mixed_use',
        'Other': 'other',
        'residential': 'residential',
        'shop': 'shop',
        'church': 'church',
        'factory': 'factory',
        'mixed_use': 'mixed_use',
        'other': 'other'
      }
      const databasePropertyType = typeMap[form.type || 'Residential']

      if (!databasePropertyType) {
        return notify('Choose a valid property type before saving.')
      }

      const { data: savedProperty, error: saveError } = await supabase
        .from('properties')
        .insert({
          zone_id: zoneRow.id,
          building_id: propertyBuilding.id,
          unit_label: form.unitLabel?.trim() || null,
          address: propertyAddress,
          property_name: form.owner.trim(),
          property_type: databasePropertyType,
          status: 'pending_zone',
          created_by: (await supabase.auth.getUser()).data.user?.id
        })
        .select('id, property_code, address, property_name, property_type, status, zone_id, building_id, unit_label')
        .single()

      if (saveError || !savedProperty) {
        return notify(`Property was not saved: ${saveError?.message || 'No record returned'}`)
      }

      setProperties(old => [{
        id: savedProperty.id,
        code: savedProperty.property_code,
        address: savedProperty.address,
        zone: zoneRow.name,
        type: savedProperty.property_type,
        owner: savedProperty.property_name || 'Not recorded',
        status: savedProperty.status,
        buildingId: savedProperty.building_id,
        unitLabel: savedProperty.unit_label || '',
        residents: 0
      }, ...old.filter(item => item.id !== savedProperty.id)])
      setCloudPropertyCount(count => (count ?? 0) + 1)
      setCloudPropertiesLoaded(true)
      setCloudPropertyError('')
      setModal('')
      setForm({})
      notify('Property saved to Supabase successfully.')
      return
    }

    if (modal === 'Resident' || modal === 'Landlord / Tenant') {
      if (!form.name?.trim()) return notify('Enter the person’s name.')
      if (!form.property?.trim()) {
        return notify('Enter the property code before saving this resident.')
      }

      const residentTypes = {
        Resident: 'family_member',
        Landlord: 'landlord',
        Tenant: 'tenant',
        'Shop owner': 'owner',
        'Household head': 'family_member',
        Other: 'other'
      }

      const { data: zoneRow, error: zoneError } = await supabase
        .from('zones')
        .select('id, name')
        .eq('name', selectedZone)
        .single()

      if (zoneError || !zoneRow) {
        return notify('Could not find that estate zone in Supabase.')
      }

      const { data: propertyRow, error: propertyError } = await supabase
        .from('properties')
        .select('id, property_code, zone_id')
        .eq('property_code', form.property.trim())
        .eq('zone_id', zoneRow.id)
        .single()

      if (propertyError || !propertyRow) {
        console.error('Property lookup failed:', {
          propertyError,
          propertyCode: form.property.trim(),
          selectedZone,
          zoneId: zoneRow.id
        })
        return notify(
          propertyError
            ? `Property lookup error: ${propertyError.message} (${propertyError.code || 'no code'})`
            : 'No matching property was returned. Check the browser console for details.'
        )
      }

      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        return notify('Your session could not be verified. Please sign in again.')
      }

      const personType = form.role || (modal === 'Landlord / Tenant' ? 'Landlord' : 'Resident')

      const { data: savedResident, error: saveError } = await supabase
        .from('residents')
        .insert({
          zone_id: propertyRow.zone_id,
          property_id: propertyRow.id,
          full_name: form.name.trim(),
          phone: form.phone?.trim() || null,
          occupation: form.occupation?.trim() || null,
          employment_status: form.employmentStatus || null,
          skills_services: form.skillsServices?.trim() || null,
          job_opportunities_opt_in: form.jobOpportunitiesOptIn === true,
          resident_type: residentTypes[personType] || 'other',
          is_household_head: personType === 'Household head',
          status: 'draft',
          created_by: userData.user.id
        })
        .select('id, full_name, phone, resident_type, occupation, employment_status, skills_services, job_opportunities_opt_in, status')
        .single()

      if (saveError) {
        console.error('Resident save failed:', saveError)
        return notify(`Resident was not saved: ${saveError.message}`)
      }

      setResidents(old => [...old, {
        id: savedResident.id,
        name: savedResident.full_name,
        property: propertyRow.property_code,
        zone: selectedZone,
        role: personType,
        phone: savedResident.phone || '',
        occupation: savedResident.occupation || '',
        employmentStatus: savedResident.employment_status || '',
        skillsServices: savedResident.skills_services || '',
        jobOpportunitiesOptIn: savedResident.job_opportunities_opt_in ?? false,
        status: 'Pending'
      }])

      setModal('')
      setForm({})
      notify('Resident saved successfully to Supabase.')
      return
    }

    if (modal === 'Vehicle') {
      const plate = String(form.plate || '').trim().toUpperCase().replace(/\s+/g, '-')
      const propertyRow = properties.find(item => item.code === form.property)
      const residentRow = residents.find(item => item.id === form.residentId)
      if (!propertyRow) return notify('Choose the home this vehicle belongs to.')
      if (!residentRow) return notify('Choose the resident who drives this vehicle.')
      if (!/^[A-Z0-9-]{4,12}$/.test(plate)) return notify('Enter a valid plate number, e.g. KJA-123-XY.')
      if (!supabase) return notify('Supabase is not configured. Vehicle was not saved.')

      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        return notify('Your session could not be verified. Please sign in again.')
      }

      const vehicleTypes = { Car: 'car', SUV: 'suv', Motorcycle: 'motorcycle', Van: 'van', Bus: 'bus', Truck: 'truck', Other: 'other' }

      const { data: savedVehicle, error: saveError } = await supabase
        .from('vehicles')
        .insert({
          zone_id: propertyRow.zoneId,
          resident_id: residentRow.id,
          plate_number: plate,
          vehicle_type: vehicleTypes[form.type || 'Car'] || 'car',
          make: form.make?.trim() || null,
          colour: form.colour?.trim() || null,
          status: 'draft',
          created_by: userData.user.id
        })
        .select('id, zone_id, resident_id, plate_number, vehicle_type, make, colour, status, qr_token')
        .single()

      if (saveError || !savedVehicle) {
        const duplicate = /duplicate|unique/i.test(saveError?.message || '')
        return notify(duplicate ? `${plate} is already registered in this zone.` : `Vehicle was not saved: ${saveError?.message || 'No record returned'}`)
      }

      const building = buildingsById[propertyRow.buildingId]
      setVehicles(old => [{
        id: savedVehicle.id,
        plate: savedVehicle.plate_number,
        owner: residentRow.name,
        ownerRole: residentRow.role,
        property: propertyRow.code,
        home: buildingAddress(building, propertyRow.unitLabel) || propertyRow.address,
        buildingCode: building?.code || '',
        zone: propertyRow.zone,
        type: form.type || 'Car',
        make: savedVehicle.make || '',
        colour: savedVehicle.colour || '',
        status: 'Pending',
        rawStatus: savedVehicle.status,
        zoneId: savedVehicle.zone_id,
        qrToken: savedVehicle.qr_token
      }, ...old.filter(item => item.id !== savedVehicle.id)])

      setModal('')
      setForm({})
      notify(`${plate} registered to ${residentRow.name}. They use their normal gate pass to drive in.`)
      return
    }

    if (modal === 'Staff member') {
      if (!supabase) {
        return notify('Supabase is not configured. Staff was not created.')
      }

      if (!['central_admin', 'zone_admin'].includes(currentRole)) {
        return notify('Only an authorised Central Admin or Zone Admin can add staff.')
      }

      if (!form.name?.trim()) return notify('Enter the staff member’s name.')

      const roleValues = {
        'Zone Admin': 'zone_admin',
        'Census Officer': 'census_officer',
        'Security Officer': 'security_officer'
      }
      const selectedRole = roleValues[form.role || 'Census Officer']

      if (!selectedRole) return notify('Choose a valid staff role.')
      if (currentRole === 'zone_admin' && selectedRole === 'zone_admin') {
        return notify('Only a Central Admin can create Zone Admin accounts.')
      }

      if (form.staffType === 'security_account') {
        if (selectedRole !== 'security_officer') {
          return notify('Choose Security Officer to create a security account.')
        }

        const rank = form.securityRank || 'officer'

        if (!normalizePhone(form.phone)) {
          return notify('Enter a valid phone number. Security officers sign in with their phone number.')
        }

        if (rank === 'chief' && currentRole !== 'central_admin') {
          return notify('Only the Central Admin can create the Chief Security Officer account.')
        }

        const { data: result, error } = await supabase.functions.invoke(
          'create-security-account',
          {
            body: {
              full_name: form.name.trim(),
              phone: form.phone?.trim() || '',
              security_rank: rank
            }
          }
        )

        if (error) {
          let message = error.message || 'Security account creation failed.'
          try {
            const responseBody = await error.context?.json()
            if (responseBody?.error) message = responseBody.error
          } catch {
            // Keep the original function error if no JSON response is available.
          }
          return notify(`Security account was not created: ${message}`)
        }

        if (!result?.staff || !result?.temporary_password) {
          return notify(result?.error || 'No security account credentials were returned.')
        }

        const securityStaff = result.staff
        setStaff(old => [{
          id: securityStaff.id,
          name: securityStaff.full_name,
          username: securityStaff.username,
          role: securityStaff.security_rank === 'chief'
            ? 'Chief Security Officer'
            : 'Security Officer',
          zone: 'Estate-wide',
          phone: formatPhone(securityStaff.phone),
          status: securityStaff.active ? 'Active' : 'Inactive',
          hasAccount: true
        }, ...old.filter(item => item.id !== securityStaff.id)])

        setSecurityCredentials({
          title: 'Security account created',
          phone: securityStaff.phone,
          temporaryPassword: result.temporary_password,
          fullName: securityStaff.full_name
        })
        setModal('')
        setForm({})
        notify('Security account created. Securely share the temporary password with the officer.')
        return
      }

      if (form.staffType !== 'account') {
        const zoneRow = availableZones.find(item => item.name === selectedZone)
        if (!zoneRow) return notify('Choose a valid estate zone.')

        const { data: authData, error: authError } = await supabase.auth.getUser()
        if (authError || !authData.user) {
          return notify('Your login could not be verified. Please sign in again.')
        }

        const { data: record, error: recordError } = await supabase
          .from('staff_directory')
          .insert({
            full_name: form.name.trim(),
            phone: form.phone?.trim() || null,
            role: selectedRole,
            zone_id: zoneRow.id,
            created_by: authData.user.id
          })
          .select('id, full_name, phone, role, active, zone_id')
          .single()

        if (recordError || !record) {
          return notify(
            `Staff record was not saved: ${recordError?.message || 'No record returned'}`
          )
        }

        const roleLabels = {
          zone_admin: 'Zone Admin',
          census_officer: 'Census Officer',
          security_officer: 'Security Officer'
        }

        setStaff(old => [{
          id: record.id,
          name: record.full_name,
          role: `${roleLabels[record.role] || record.role} · Record only`,
          zone: zoneRow.name,
          phone: record.phone || '',
          status: record.active ? 'Active' : 'Inactive'
        }, ...old.filter(item => item.id !== record.id)])

        setModal('')
        setForm({})
        notify('Staff directory record saved. No login account was created.')
        return
      }

      if (!normalizePhone(form.phone)) {
        return notify('Enter a valid phone number. Staff sign in with their phone number.')
      }

      const { data: result, error } = await supabase.functions.invoke(
        'create-staff-account',
        {
          body: {
            full_name: form.name.trim(),
            email: form.email?.trim().toLowerCase() || '',
            phone: form.phone.trim(),
            role: selectedRole,
            zone_name: selectedZone
          }
        }
      )

      if (error) {
        let message = error.message || 'The staff account could not be created.'
        try {
          const responseBody = await error.context?.json()
          if (responseBody?.error) message = responseBody.error
        } catch {
          // Keep the original function error when no JSON response is available.
        }
        return notify(`Staff was not created: ${message}`)
      }

      if (!result?.staff) {
        return notify(result?.error || 'No staff account was returned by Supabase.')
      }

      const roleLabels = {
        zone_admin: 'Zone Admin',
        census_officer: 'Census Officer',
        security_officer: 'Security Officer'
      }

      setStaff(old => [{
        id: result.staff.id,
        name: result.staff.full_name,
        role: roleLabels[result.staff.role] || result.staff.role,
        zone: result.staff.zone_name,
        phone: formatPhone(result.staff.phone),
        status: result.staff.active ? 'Active' : 'Inactive',
        hasAccount: true
      }, ...old.filter(item => item.id !== result.staff.id)])

      if (result.temporary_password) {
        setSecurityCredentials({
          title: 'Staff account created',
          phone: result.staff.phone,
          temporaryPassword: result.temporary_password,
          fullName: result.staff.full_name
        })
      }
      setModal('')
      setForm({})
      notify('Staff account created. Share the temporary password with them directly.')
      return
    }

    setModal('')
    setForm({})
    notify(`${modal} added in this browser demo. Only property registration is connected to Supabase so far.`)
  }


  async function reviewBuildingSubmission(item, decision) {
    if (!supabase) {
      return notify('Supabase is not configured.')
    }

    const status = String(item.status).toLowerCase()
    const canReview =
      ['pending_zone', 'pending_central'].includes(status) &&
      (
        currentRole === 'central_admin' ||
        (currentRole === 'zone_admin' && currentZoneId === item.zoneId)
      )

    if (!canReview || !['approve', 'reject'].includes(decision)) {
      return notify('Your role is not permitted to review this building at this stage.')
    }

    const { error } = await supabase.rpc('review_building_submission', {
      p_submission_id: item.submissionId,
      p_decision: decision,
      p_notes: null
    })

    if (error) {
      console.error('Building review failed:', error.message)
      return notify(`Building review failed: ${error.message}`)
    }

    const nextStatus = decision === 'approve' ? 'approved' : 'rejected'

    setBuildings(old => old.map(building =>
      building.id === item.buildingId
        ? { ...building, status: nextStatus }
        : building
    ))

    notify(
      decision === 'reject'
        ? `Building ${item.code} rejected.`
        : `Building ${item.code} approved.`
    )
  }

  async function reviewProperty(item, decision) {
    if (!supabase) {
      return notify('Supabase is not configured.')
    }

    const status = String(item.status).toLowerCase()
    const isZoneHeadForProperty =
      currentRole === 'zone_admin' &&
      Boolean(currentZoneId) &&
      currentZoneId === item.zoneId

    const isCentralAdmin = currentRole === 'central_admin'
    const statusIsReviewable =
      status === 'pending_zone' || status === 'pending_central'

    if (
      !['approve', 'reject'].includes(decision) ||
      !statusIsReviewable ||
      !(isCentralAdmin || isZoneHeadForProperty)
    ) {
      return notify('Your role is not permitted to review this property.')
    }

    const nextStatus = decision === 'approve' ? 'approved' : 'rejected'

    const { data: updated, error } = await supabase
      .from('properties')
      .update({ status: nextStatus })
      .eq('id', item.id)
      .eq('status', status)
      .select('id, status')
      .maybeSingle()

    if (error) {
      console.error('Property review update failed:', error.message)
      return notify(`Review failed: ${error.message}`)
    }

    if (!updated) {
      return notify('No property was updated. Check your permissions and refresh the queue.')
    }

    setProperties(old => old.map(property =>
      property.id === updated.id
        ? { ...property, status: updated.status }
        : property
    ))

    notify(
      nextStatus === 'approved'
        ? 'Property approved and saved.'
        : 'Property rejected and saved.'
    )
  }

  function exportCsv() {
    const data = page === 'Buildings' ? filteredBuildings : page === 'Residents' ? residents : page === 'Vehicles' ? vehicles : page === 'Households' ? households : properties
    const headers = Object.keys(data[0] || { id: '' })
    const csv = [headers.join(','), ...data.map(row => headers.map(key => `"${String(row[key] ?? '').replaceAll('"', '""')}"`).join(','))].join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
    link.download = `irepo-${page.toLowerCase().replaceAll(' ', '-')}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    notify('CSV export downloaded.')
  }

  function removeProperty(id) {
    setProperties(old => old.filter(item => item.id !== id))
    notify('Property removed from this browser.')
  }

  const counts = [
    { label: 'Registered properties', value: properties.length, note: 'Across four estate zones', icon: House, color: 'blue' },
    { label: 'Residents & occupants', value: residents.length, note: 'Landlords, tenants and residents', icon: Users, color: 'green' },
    { label: 'Registered vehicles', value: vehicles.length, note: 'Vehicle census records', icon: Car, color: 'purple' },
    { label: 'Pending approvals', value: approvals.length, note: 'Awaiting administrative review', icon: ClipboardCheck, color: 'orange' },
  ]

  const zoneStats = ['Zone A', 'Zone B', 'Zone C', 'Zone D'].map(name => {
    const total = properties.filter(p => p.zone === name).length
    const approved = properties.filter(
      p => p.zone === name && String(p.status).toLowerCase() === 'approved'
    ).length
    return { name, total, approved, percent: total ? Math.round(approved / total * 100) : 0 }
  })

  const currentInitials = (currentFullName || 'EA')
    .trim().split(/\s+/).slice(0, 2)
    .map(part => part[0]).join('').toUpperCase()
  const currentZoneName = availableZones.find(
    zone => zone.id === currentZoneId
  )?.name

  const currentRoleLabel = currentRole === 'zone_admin'
    ? `Zone Admin${currentZoneName ? ` · ${currentZoneName}` : ''}`
    : currentRole
      ? currentRole.replaceAll('_', ' ').replace(/\b\w/g, char => char.toUpperCase())
      : 'Profile not verified'

  const canManageStreets =
    currentRole === 'central_admin' || currentRole === 'zone_admin'

  const pageTitle = isSecurity ? 'Gate Check' : page
  const pageDescription = {
    Dashboard: 'A complete picture of your estate census and security records.',
    Properties: 'Register and manage every property across the four zones.',
    Residents: 'Manage resident, landlord and tenant records.',
    Households: 'View household occupancy and property assignments.',
    Vehicles: 'Maintain vehicle registrations for estate access.',
    'Staff & Security': 'Manage census officers, zone administrators and gate security.',
    'Street Management': 'Select the active street for each zone, monitor census progress, and complete streets before moving to the next.',
    'Census Campaigns': 'Create and manage census campaigns, officer assignments, and campaign history.',
    Approvals: 'Review census submissions through the estate approval process.',
    'Access Logs': 'Monitor recorded security and gate activity.',
    'Site Visits': 'Who opened the site and who signed in. Only you can see this page.'
  }[page] || ''
  const headingDescription = isSecurity
    ? 'Check resident access codes at the estate gate.'
    : pageDescription

  const buildingFormZone = availableZones.find(item => item.name === form.zone)
  const buildingFormSetting = censusSettings.find(item => item.zone_id === buildingFormZone?.id)
  const buildingFormStreet = availableStreets.find(item => item.id === buildingFormSetting?.active_street_id)

  // On phones: swipe right from the left edge to open the menu, swipe left to close it.
  function onShellTouchStart(event) {
    if (window.innerWidth > 700) return
    const point = event.touches[0]
    if (!mobileMenu && point.clientX > 28) return
    menuSwipe.current = { x: point.clientX, y: point.clientY }
  }

  function onShellTouchEnd(event) {
    const start = menuSwipe.current
    menuSwipe.current = null
    if (!start) return
    const point = event.changedTouches[0]
    const dx = point.clientX - start.x
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(point.clientY - start.y) * 1.5) return
    if (dx > 0 && !mobileMenu) setMobileMenu(true)
    if (dx < 0 && mobileMenu) setMobileMenu(false)
  }

  return (
    <div className="app-shell" onTouchStart={onShellTouchStart} onTouchEnd={onShellTouchEnd}>
      {mobileMenu && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Building2 size={23} /></div>
          <div><strong>Irepo Estate</strong><span>ESTATE MANAGEMENT</span></div>
          <button className="icon-button close-menu" onClick={() => setMobileMenu(false)} aria-label="Close menu"><X size={19} /></button>
        </div>
        <div className="estate-selector"><div className="estate-symbol"><House size={17} /></div><div><strong>Irepo Residential Estate</strong><span>Lagos, Nigeria</span></div><ChevronDown size={15} /></div>
        <div className="nav-scroll">
          {navGroups.map(group => <div className="nav-group" key={group.label}>
            <p className="nav-label">{group.label}</p>
            {[...group.items, ...(group.label === 'MANAGEMENT' && isSiteOwner ? [{ id: 'Site Visits', icon: Eye }] : [])].filter(item => canOpenPage(currentRole, item.id)).map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setSearch(''); setMobileMenu(false) }}>
              <item.icon size={18} strokeWidth={1.8} /><span>{item.id}</span>
              {item.id === 'Approvals' && approvals.length > 0 && <span className="nav-count">{approvals.length}</span>}
            </button>)}
          </div>)}
        </div>
        <div className="sidebar-bottom">
          <div className={`demo-banner ${isOnline ? '' : 'is-offline'}`}><span className="status-dot" /><div><strong>{isOnline ? 'Connected' : 'Offline'}</strong><span>{isOnline ? 'Records are saved to the estate database' : 'Changes need an internet connection'}</span></div></div>
          <div className="profile"><div className="avatar">{currentInitials}</div><div><strong>{currentFullName || "Signed-in user"}</strong><span>{currentRoleLabel}</span></div></div>
          <button type="button" className="sidebar-signout" onClick={handleSignOut}><LogOut size={16} /> Sign out</button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button menu-trigger" aria-label="Open menu" onClick={() => setMobileMenu(true)}><Menu size={21} /></button>
          <div className="breadcrumb">Irepo Estate <span>/</span> <strong>{pageTitle}</strong></div>
          <div className="topbar-right">
            <div className={`sync-indicator ${isOnline ? '' : 'is-offline'}`}><span className="status-dot" /> {isOnline ? 'Live data' : 'Offline'}</div>
            <NotificationBell profileId={profile?.id} onOpenLink={link => { if (!isSecurity && link !== 'Gate Check') setPage(link); setMobileMenu(false) }} />
            <div className="top-avatar" title={currentFullName || ''}>{currentInitials}</div>
            <button type="button" className="signout-button" onClick={handleSignOut}><LogOut size={16} /><span>Sign out</span></button>
          </div>
        </header>

        {(cloudPropertyError || cloudResidentError || cloudHouseholdError || cloudVehicleError || cloudBuildingError) && currentRole !== 'security_officer' && (
          <div className="load-error-banner" role="alert">
            <AlertCircle size={16} />
            <span>Some records could not be loaded: {[cloudPropertyError, cloudResidentError, cloudHouseholdError, cloudVehicleError, cloudBuildingError].filter(Boolean).join(' · ')}</span>
          </div>
        )}

        <div className="content" key={page}>
          {!isSecurity && <div className="page-heading">
            <div><div className="eyebrow"><MapPin size={13} /> IREPO RESIDENTIAL ESTATE</div><h1>{pageTitle}</h1><p>{headingDescription}</p></div>
            <div className="heading-actions">
              {page !== 'Dashboard' && page !== 'Approvals' && page !== 'Access Logs' && page !== 'Site Visits' && <button className="button button-secondary" onClick={exportCsv}><Download size={16} /> Export CSV</button>}
              {['Properties', 'Residents', 'Households', 'Vehicles', 'Staff & Security'].includes(page) && <button className="button button-primary" onClick={() => openForm(page === 'Properties' ? 'Property' : page === 'Residents' ? 'Resident' : page === 'Households' ? 'Household' : page === 'Vehicles' ? 'Vehicle' : 'Staff member')}><Plus size={17} /> Add {page === 'Properties' ? 'property' : page === 'Residents' ? 'person' : page === 'Households' ? 'household' : page === 'Vehicles' ? 'vehicle' : 'staff'}</button>}
              {page === 'Dashboard' && canEditCensus && <button className="button button-primary" onClick={() => openForm('Property')}><Plus size={17} /> Register property</button>}

              {page === 'Buildings' && <button type="button" className="button button-primary" onClick={() => openForm('Building')}><Plus size={17} /> Register Building</button>}
            </div>
          </div>}

          {page !== 'Dashboard' && page !== 'Approvals' && page !== 'Access Logs' && page !== 'Census Campaigns' && page !== 'Site Visits' && <div className="toolbar">
            <div className="search-box"><Search size={17} /><input placeholder={`Search ${page.toLowerCase()}...`} value={search} onChange={e => setSearch(e.target.value)} /></div>
            <div className="select-wrap"><Filter size={15} /><select value={zone} onChange={e => setZone(e.target.value)}>{zones.map(z => <option key={z}>{z}</option>)}</select><ChevronDown size={14} /></div>
          </div>}

          {page === 'Dashboard' && currentRole === 'pending' && (
            <section className="panel data-panel">
              <div className="role-notice">
                <AlertCircle size={20} />
                <span><strong>Your account is waiting for setup</strong><br />An estate administrator needs to assign your role and zone before you can use the system.</span>
              </div>
            </section>
          )}

          {page === 'Dashboard' && currentRole !== 'pending' && (currentRole === 'security_officer' ? (
            <Suspense fallback={pageLoading}><GateCheck officerName={currentFullName} /></Suspense>
          ) : <>
            <div className="stats-grid">{counts.map(card => <div className="stat-card" key={card.label}>
              <div className="stat-top"><span>{card.label}</span><div className={`stat-icon ${card.color}`}><card.icon size={19} /></div></div>
              <div className="stat-value">{card.value.toLocaleString()}</div><div className="stat-note">{card.note}</div>
            </div>)}</div>
            <div className="dashboard-grid">
              <section className="panel zone-panel"><div className="panel-heading"><div><h2>Zone census progress</h2><p>Approval status across the four estate zones</p></div><button className="text-button" onClick={() => setPage('Properties')}>View records <ArrowUpRight size={15} /></button></div>
                <div className="zone-list">{zoneStats.map((item, index) => <div className="zone-row" key={item.name}><div className={`zone-badge zone-${index}`}>{String.fromCharCode(65 + index)}</div><div className="zone-details"><div className="zone-line"><strong>{item.name}</strong><span>{item.approved} of {item.total} approved</span></div><div className="progress-track"><div className="progress-fill" style={{ width: `${item.percent}%` }} /></div></div><span className="zone-percent">{item.percent}%</span></div>)}</div>
              </section>
              <section className="panel approval-panel"><div className="panel-heading"><div><h2>Pending approvals</h2><p>Items requiring administrator review</p></div><span className="count-pill">{approvals.length} pending</span></div>
                {approvals.length ? <div className="approval-list">{approvals.slice(0, 4).map(item => <div className="approval-row" key={item.id}><div className="approval-icon"><ClipboardCheck size={18} /></div><div className="approval-info"><strong>{item.title}</strong><span>{item.subtitle}</span><small><Clock size={12} /> {item.stage}</small></div></div>)}</div> : <div className="empty-state"><CheckCircle2 size={28} /><p>No pending approvals</p></div>}
                {isAdmin && <button className="button button-secondary full-button" onClick={() => setPage('Approvals')}>Review approval queue <ArrowUpRight size={15} /></button>}
              </section>
            </div>
            <section className="panel recent-panel"><div className="panel-heading"><div><h2>Recently registered properties</h2><p>Latest property census records</p></div><button className="text-button" onClick={() => setPage('Properties')}>View all <ArrowUpRight size={15} /></button></div><PropertyTable items={[...properties].slice(-4).reverse()} onDelete={removeProperty} buildingsById={buildingsById} compact /></section>
          </>)}

          {page === 'Street Management' && (
            <section className="panel data-panel">
              <div className="panel-heading">
                <div>
                  <h2>Street census control</h2>
                  <p>Each zone progresses through its streets independently.</p>
                </div>
                <span className="count-pill">Zones A–D</span>
              </div>

              {!supabase ? (
                <div className="empty-state"><p>Supabase is not configured.</p></div>
              ) : censusSettingsLoading ? (
                <div className="empty-state"><p>Loading street census settings…</p></div>
              ) : censusSettingsError ? (
                <div className="empty-state">
                  <p>Could not load street census settings.</p>
                  <small>{censusSettingsError}</small>
                  <button type="button" className="button button-secondary" onClick={refreshCensusSettings}>Retry</button>
                </div>
              ) : (
                <div className="table-scroll">
                  <table>
                    <thead><tr><th>ZONE</th><th>ACTIVE STREET</th><th>STATUS</th><th>{canManageStreets ? 'ADMIN ACTIONS' : 'ACCESS'}</th></tr></thead>
                    <tbody>
                      {availableZones
                        .filter(zoneRow => censusSettings.some(setting => setting.zone_id === zoneRow.id))
                        .map(zoneRow => {
                          const setting = censusSettings.find(item => item.zone_id === zoneRow.id)
                          const activeStreet = availableStreets.find(item => item.id === setting?.active_street_id)
                          const zoneStreets = availableStreets.filter(item => item.zone_id === zoneRow.id)
                          const canManageThisZone = canManageStreets &&
                            (currentRole === 'central_admin' || currentZoneId === zoneRow.id)

                          return (
                            <tr key={zoneRow.id}>
                              <td><strong>{zoneRow.name}</strong></td>
                              <td>{activeStreet ? `${activeStreet.street_code} — ${activeStreet.street_name}` : 'No street selected'}</td>
                              <td><Status value={setting?.street_status === 'in_progress' ? 'In Progress' : setting?.street_status === 'completed' ? 'Completed' : 'Not Started'} /></td>
                              <td>
                                {canManageThisZone ? (
                                  <div style={{display:'flex',flexDirection:'column',gap:'8px',minWidth:'190px'}}>
                                    <select
                                      value={selectedStreetByZone[zoneRow.id] ??
                                        (setting?.street_status === 'completed' ? '' : setting?.active_street_id || '')}
                                      onChange={event => setSelectedStreetByZone(current => ({...current,[zoneRow.id]:event.target.value}))}
                                    >
                                      <option value="">Select next street…</option>
                                      {zoneStreets.map(street => (
                                        <option key={street.id} value={street.id}>
                                          {street.street_code} — {street.street_name}
                                        </option>
                                      ))}
                                    </select>
                                    <button type="button" className="button button-primary" disabled={streetActionLoading} onClick={() => handleStreetAction('select', zoneRow)}>
                                      {setting?.street_status === 'in_progress' ? 'Confirm active street' : 'Start selected street'}
                                    </button>
                                    {setting?.street_status === 'in_progress' && (
                                      <button type="button" className="button button-secondary" disabled={streetActionLoading}
                                        onClick={() => window.confirm(`Mark ${activeStreet?.street_name || 'this street'} as completed? You must finish it before starting another street.`) && handleStreetAction('complete', zoneRow)}>
                                        Complete street
                                      </button>
                                    )}
                                  </div>
                                ) : <span>Read only</span>}
                              </td>
                            </tr>
                          )
                        })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="role-notice">
                <Building2 size={17} />
                <span>Census officers can register buildings only on their zone’s active street while its census is in progress. An administrator must complete the current street before selecting another.</span>
              </div>
            </section>
          )}

          {page === 'Street Management' && (
            <section className="panel data-panel">
              <div className="panel-heading">
                <div>
                  <h2>Streets</h2>
                  <p>{availableStreets.length} streets, in order from the gate. {currentRole === 'central_admin' ? 'Move a street when you confirm which zone it belongs to.' : ''}</p>
                </div>
                <span className="count-pill">Zones A–D</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>FROM GATE</th><th>STREET</th><th>ZONE</th><th>BUILDINGS</th>{currentRole === 'central_admin' && <th>MOVE TO ZONE</th>}</tr></thead>
                  <tbody>
                    {[...availableStreets]
                      .sort((a, b) => (a.gate_order ?? 999) - (b.gate_order ?? 999) || a.street_code.localeCompare(b.street_code))
                      .map(street => {
                        const streetZone = availableZones.find(item => item.id === street.zone_id)
                        return (
                          <tr key={street.id}>
                            <td>{street.gate_order ? `#${street.gate_order}` : '—'}</td>
                            <td><div className="building-cell"><div><strong>{street.street_name}</strong><span>{street.street_code}</span></div></div></td>
                            <td>{streetZone?.name || 'Unknown'}</td>
                            <td>{buildings.filter(item => item.streetId === street.id).length}</td>
                            {currentRole === 'central_admin' && <td>
                              <div className="street-move">
                                <select value={streetMoves[street.id] || ''} onChange={event => setStreetMoves(current => ({ ...current, [street.id]: event.target.value }))} aria-label={`Move ${street.street_name} to zone`}>
                                  <option value="">Choose zone…</option>
                                  {availableZones.filter(item => item.id !== street.zone_id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                                </select>
                                <button type="button" className="button button-secondary" disabled={!streetMoves[street.id] || streetMoving === street.id} onClick={() => moveStreet(street)}>
                                  {streetMoving === street.id ? 'Moving…' : 'Move'}
                                </button>
                              </div>
                            </td>}
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {page === 'Census Campaigns' && <Suspense fallback={<div className="empty-state"><p>Loading census campaigns…</p></div>}><CensusCampaigns currentRole={currentRole} availableZones={availableZones} notify={notify} /></Suspense>}

          {page === 'Buildings' && <section className="panel data-panel">
            <div className="panel-heading">
              <div>
                <h2>Building register</h2>
                <p>{cloudBuildingError ? 'Could not load building records.' : !cloudBuildingsLoaded ? 'Loading buildings from Supabase…' : `${filteredBuildings.length} building records found`}</p>
              </div>
              <span className="count-pill">Cloud records</span>
            </div>
            {cloudBuildingError
              ? <div className="empty-state"><AlertCircle size={24} /><p>Buildings could not be loaded from Supabase.</p><small>{cloudBuildingError}</small></div>
              : !cloudBuildingsLoaded
                ? <div className="empty-state"><p>Loading building records…</p></div>
                : <div className="table-scroll">
                    <table>
                      <thead><tr><th>BUILDING CODE</th><th>STREET</th><th>PHYSICAL HOUSE NO.</th><th>BUILDING NAME</th><th>ZONE</th><th>STATUS</th><th>ACTION</th></tr></thead>
                      <tbody>
                        {filteredBuildings.map(item => <tr key={item.id}>
                          <td className="code-cell"><strong>{item.code}</strong></td>
                          <td>{item.streetCode ? `${item.streetCode} — ` : ''}{item.street}</td>
                          <td>{item.physicalHouseNumber || '—'}</td>
                          <td>{item.name || '—'}</td>
                          <td>{item.zone}</td>
                          <td><Status value={item.status} /></td>
                          <td>
                            {String(item.status).toLowerCase() === 'draft'
                              ? <button type="button" className="button button-secondary" onClick={() => submitBuildingForReview(item)}>Submit for Review</button>
                              : <span>—</span>}
                          </td>
                        </tr>)}
                      </tbody>
                    </table>
                    {filteredBuildings.length === 0 && <Empty />}
                  </div>}
            <div className="role-notice">
              <Building2 size={17} />
              <span>Buildings are registered separately from properties and households. Existing sample records have not been linked to buildings.</span>
            </div>
          </section>}

          {page === 'Properties' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Property register</h2><p>{filteredProperties.length} records found</p></div><span className="count-pill">4 zones</span></div><PropertyTable items={filteredProperties} onDelete={removeProperty} buildingsById={buildingsById} onAssignBuilding={isAdmin ? property => setBuildingAssign({ id: property.id, code: property.code, address: property.address, zone: property.zone, buildingId: property.buildingId || '', unitLabel: property.unitLabel || '' }) : undefined} /></section>}

          {page === 'Residents' && <section className="panel data-panel"><div className="panel-heading"><div><h2>People register</h2><p>{filteredResidents.length} residents, landlords and tenants</p></div></div><div className="table-scroll"><table><thead><tr><th>PERSON</th><th>PROPERTY</th><th>ZONE</th><th>ROLE</th><th>PHONE</th><th>STATUS</th>{canManageAccessCodes && <th>ACCESS</th>}</tr></thead><tbody>{filteredResidents.map(p => <tr key={p.id}><td><div className="person-cell"><div className="mini-avatar"><UserRound size={15} /></div><strong>{p.name}</strong></div></td><td className="code-cell">{p.property}</td><td>{p.zone}</td><td>{p.role}</td><td>{p.phone}</td><td><Status value={p.status} /></td>{canManageAccessCodes && <td>{p.rawStatus === 'approved' ? <button type="button" className="text-button" onClick={() => setAccessCodeResident(p)}><KeyRound size={13} /> Access &amp; portal</button> : <span className="muted-cell">After approval</span>}</td>}</tr>)}</tbody></table>{filteredResidents.length === 0 && <Empty />}</div></section>}

          {page === 'Households' && <section className="panel data-panel">
            <div className="panel-heading">
              <div>
                <h2>Household register</h2>
                <p>{cloudHouseholdError ? 'Could not load household records.' : !cloudHouseholdsLoaded ? 'Loading household records from Supabase…' : `${households.filter(h => (zone === 'All zones' || zone === 'All Zones' || h.zone === zone) && [h.code, h.property, h.address, h.occupancyType, h.status].some(value => String(value ?? '').toLowerCase().includes(search.toLowerCase()))).length} household records found`}</p>
              </div>
              <span className="count-pill">Cloud records</span>
            </div>
            {cloudHouseholdError
              ? <div className="empty-state"><AlertCircle size={24} /><p>Households could not be loaded from Supabase.</p><small>{cloudHouseholdError}</small></div>
              : !cloudHouseholdsLoaded
                ? <div className="empty-state"><p>Loading household records…</p></div>
                : <div className="table-scroll">
                    <table>
                      <thead><tr><th>HOUSEHOLD CODE</th><th>PROPERTY</th><th>ADDRESS</th><th>ZONE</th><th>OCCUPANCY</th><th>HOUSEHOLD SIZE</th><th>STATUS</th></tr></thead>
                      <tbody>
                        {households.filter(h => (zone === 'All zones' || zone === 'All Zones' || h.zone === zone) && [h.code, h.property, h.address, h.occupancyType, h.status].some(value => String(value ?? '').toLowerCase().includes(search.toLowerCase()))).map(h => (
                          <tr key={h.id}>
                            <td className="code-cell">{h.code || '—'}</td>
                            <td className="code-cell">{h.property}</td>
                            <td>{h.address || '—'}</td>
                            <td>{h.zone}</td>
                            <td>{h.occupancyType || '—'}</td>
                            <td>{h.size ?? '—'}</td>
                            <td><Status value={h.status || 'Unknown'} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {households.filter(h => (zone === 'All zones' || zone === 'All Zones' || h.zone === zone) && [h.code, h.property, h.address, h.occupancyType, h.status].some(value => String(value ?? '').toLowerCase().includes(search.toLowerCase()))).length === 0 && <Empty />}
                  </div>}
          </section>}

          {page === 'Vehicles' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Vehicle register</h2><p>{filteredVehicles.length} registered vehicles · drivers use their own gate pass, and the gate sees these plates when it is checked</p></div></div><div className="table-scroll"><table><thead><tr><th>NUMBER PLATE</th><th>VEHICLE</th><th>DRIVER / OWNER</th><th>HOME</th><th>BUILDING</th><th>STATUS</th></tr></thead><tbody>{filteredVehicles.map(v => <tr key={v.id}><td><span className="plate-chip">{v.plate}</span></td><td><strong className="cell-main">{[v.colour, v.make].filter(Boolean).join(' ') || v.type}</strong><small className="cell-sub">{v.type}</small></td><td><strong className="cell-main">{v.owner}</strong>{v.ownerRole && <small className="cell-sub">{v.ownerRole}</small>}</td><td><span className="cell-main">{v.home || '—'}</span><small className="cell-sub code-cell">{v.property}</small></td><td className="code-cell">{v.buildingCode || <span className="muted-cell">No building</span>}</td><td><Status value={v.status} /></td></tr>)}</tbody></table>{filteredVehicles.length === 0 && <Empty />}</div></section>}

          {page === 'Staff & Security' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Estate staff directory</h2><p>{filteredStaff.length} staff members found</p></div></div><div className="staff-filters">
            <label>
              <span>Role</span>
              <select value={staffRoleFilter} onChange={e => setStaffRoleFilter(e.target.value)}>
                <option>All Roles</option>
                {['Zone Admin', 'Census Officer', 'Security Officer', 'Chief Security Officer', 'Central Admin'].map(role => (
                  <option key={role}>{role}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Zone</span>
              <select value={staffZoneFilter} onChange={e => setStaffZoneFilter(e.target.value)}>
                {zones.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
          </div><div className="table-scroll"><table><thead><tr><th>STAFF MEMBER</th><th>ROLE</th><th>ZONE</th><th>PHONE</th><th>STATUS</th><th>SIGN-IN</th></tr></thead><tbody>{filteredStaff.map(s => <tr key={s.id}><td><div className="person-cell"><div className="mini-avatar"><ShieldCheck size={15} /></div><strong>{s.name}</strong></div></td><td>{s.role}</td><td>{s.zone}</td><td>{s.phone || (s.hasAccount ? <span className="muted-text">No phone yet</span> : '')}</td><td><Status value={s.status} /></td><td>{s.hasAccount ? <div className="staff-actions"><button type="button" className="button button-secondary" onClick={() => setPhoneEdit({ id: s.id, name: s.name, phone: s.phone })}>{s.phone ? 'Change phone' : 'Set phone'}</button><button type="button" className="button button-secondary" disabled={!s.phone || staffActionBusy === s.id} title={s.phone ? '' : 'Set a phone number first'} onClick={() => resetStaffPassword(s)}>{staffActionBusy === s.id ? 'Resetting…' : 'Reset password'}</button></div> : <span className="muted-text">Record only</span>}</td></tr>)}</tbody></table>{filteredStaff.length === 0 && <Empty />}</div><div className="role-notice"><ShieldCheck size={17} /><span><strong>Role structure:</strong> Everyone signs in with their phone number. Zone Admins manage Census Officer and Security Officer accounts in their own zone; Central Admins can also create Zone Admin accounts. Use Reset password when someone forgets theirs.</span></div></section>}

          {page === 'Approvals' && <section className="panel data-panel">
            <div className="panel-heading">
              <div>
                <h2>Property approval workflow</h2>
                <p>Zone review followed by central estate approval</p>
              </div>
              <span className="count-pill">{approvals.length} pending</span>
            </div>

            {!currentRole && (
              <div className="role-notice">
                <AlertCircle size={17} />
                <span>We could not verify your active staff role. Sign in with an active estate administrator account to review submissions.</span>
              </div>
            )}

            {approvals.length ? (
              <div className="approval-page-list">
                {approvals.map(item => {
                  const status = String(item.status).toLowerCase()
                  const isZoneHeadForProperty =
                    currentRole === 'zone_admin' &&
                    Boolean(currentZoneId) &&
                    currentZoneId === item.zoneId
                  const canReview =
                    (currentRole === 'central_admin' &&
                      ['pending_zone', 'pending_central'].includes(status)) ||
                    (isZoneHeadForProperty && ['pending_zone', 'pending_central'].includes(status))

                  return (
                    <div className="approval-page-row" key={item.id}>
                      <div className="approval-icon"><ClipboardCheck size={20} /></div>
                      <div className="approval-info">
                        <strong>{item.title}</strong>
                        <span>{item.subtitle}</span>
                        <small>{item.stage}</small>
                      </div>

                      {canReview && (
                        <>
                          <button className="button button-secondary"
                            onClick={() => reviewProperty(item, 'reject')}>
                            Reject
                          </button>
                          <button className="button button-primary"
                            onClick={() => reviewProperty(item, 'approve')}>
                            <CheckCircle2 size={15} /> Approve
                          </button>
                        </>
                      )}

                      {!canReview && (
                        <span className="status-pill">Awaiting authorised reviewer</span>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <Empty />
            )}
          </section>}

          {page === 'Approvals' && isAdmin && <Suspense fallback={pageLoading}><CensusReviewQueue items={censusReviewItems} currentRole={currentRole} currentZoneId={currentZoneId} onReviewed={handleCensusReviewed} onResidentLogin={handleResidentLogin} notify={notify} /></Suspense>}

          {page === 'Approvals' && <section className="panel data-panel">
            <div className="panel-heading">
              <div>
                <h2>Building submissions</h2>
                <p>Building records awaiting an authorised administrator's decision</p>
              </div>
              <span className="count-pill">{visibleBuildingApprovals.length} pending</span>
            </div>

            {buildingApprovalError ? (
              <div className="empty-state">
                <AlertCircle size={24} />
                <p>Building submissions could not be loaded.</p>
                <small>{buildingApprovalError}</small>
              </div>
            ) : canReviewBuildings && buildingApprovalLoading ? (
              <div className="empty-state">
                <p>Loading building submissions from Supabase…</p>
              </div>
            ) : visibleBuildingApprovals.length ? (
              <div className="approval-page-list">
                {visibleBuildingApprovals.map(item => {
                  const status = String(item.status).toLowerCase()
                  const canReview =
                    ['pending_zone', 'pending_central'].includes(status) &&
                    (
                      currentRole === 'central_admin' ||
                      (currentRole === 'zone_admin' && currentZoneId === item.zoneId)
                    )

                  return (
                    <div className="approval-page-row" key={item.submissionId}>
                      <div className="approval-icon">
                        <Building2 size={20} />
                      </div>
                      <div className="approval-info">
                        <strong>{item.title}</strong>
                        <span>{item.subtitle}</span>
                        <small>{item.stage}</small>
                      </div>

                      {canReview ? (
                        <>
                          <button
                            className="button button-secondary"
                            onClick={() => reviewBuildingSubmission(item, 'reject')}
                          >
                            Reject
                          </button>
                          <button
                            className="button button-primary"
                            onClick={() => reviewBuildingSubmission(item, 'approve')}
                          >
                            <CheckCircle2 size={15} /> Approve
                          </button>
                        </>
                      ) : (
                        <span className="status-pill">
                          Awaiting authorised reviewer
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <Empty />
            )}

            <div className="role-notice">
              <ShieldCheck size={17} />
              <span>
                Building decisions are recorded in the approval audit trail.
                Central Admin can review any zone; Zone Admin can review only
                their assigned zone. Either authorised administrator can make
                the final decision.
              </span>
            </div>
          </section>}

          {page === 'Access Logs' && <Suspense fallback={pageLoading}><AccessLogs /></Suspense>}
          {page === 'Site Visits' && isSiteOwner && <Suspense fallback={pageLoading}><SiteVisits /></Suspense>}

          <footer className="footer"><span>© {new Date().getFullYear()} Irepo Estate Management · Estate Census & Security System</span><MadeBy /></footer>
        </div>
      </main>

      {notice && <div className="toast"><CheckCircle2 size={18} />{notice}</div>}

      {accessCodeResident && <Suspense fallback={null}><AccessCodeModal resident={accessCodeResident} onClose={() => setAccessCodeResident(null)} notify={notify} onAccountReady={id => setResidents(old => old.map(item => item.id === id ? { ...item, hasPortalAccount: true } : item))} /></Suspense>}

      {buildingAssign && <div className="modal-backdrop" role="presentation">
        <form className="modal" role="dialog" aria-modal="true" aria-labelledby="building-assign-title" onSubmit={saveBuildingAssign}>
          <div className="modal-heading">
            <div>
              <span className="eyebrow">PROPERTY BUILDING</span>
              <h2 id="building-assign-title">{buildingAssign.address}</h2>
              <p>{buildingAssign.code} · Choose the building this home is in so its residents can be traced to it.</p>
            </div>
            <button type="button" className="icon-button" onClick={() => setBuildingAssign(null)} aria-label="Close"><X size={19} /></button>
          </div>
          <label>Building *
            <select required autoFocus value={buildingAssign.buildingId} onChange={e => setBuildingAssign({ ...buildingAssign, buildingId: e.target.value })}>
              <option value="">Select the building</option>
              {buildings.filter(item => item.zone === buildingAssign.zone && item.status !== 'rejected').map(item => <option key={item.id} value={item.id}>{buildingLabel(item)}</option>)}
            </select>
          </label>
          <label>Flat / unit
            <input placeholder="e.g. Flat 2 — leave empty if the whole building is one home" value={buildingAssign.unitLabel} onChange={e => setBuildingAssign({ ...buildingAssign, unitLabel: e.target.value })} />
          </label>
          <div className="modal-actions">
            <button type="button" className="button button-secondary" onClick={() => setBuildingAssign(null)}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={staffActionBusy === buildingAssign.id}>{staffActionBusy === buildingAssign.id ? 'Saving…' : 'Save building'}</button>
          </div>
        </form>
      </div>}

      {phoneEdit && <div className="modal-backdrop" role="presentation">
        <form className="modal" role="dialog" aria-modal="true" aria-labelledby="phone-edit-title" onSubmit={savePhoneEdit}>
          <div className="modal-heading">
            <div>
              <span className="eyebrow">SIGN-IN PHONE</span>
              <h2 id="phone-edit-title">{phoneEdit.name}</h2>
              <p>This is the number they type on the login page. Each number can belong to one account only.</p>
            </div>
            <button type="button" className="icon-button" onClick={() => setPhoneEdit(null)} aria-label="Close"><X size={19} /></button>
          </div>
          <label>Phone number *
            <input required autoFocus type="tel" inputMode="tel" placeholder="e.g. 0803 123 4567" value={phoneEdit.phone || ''} onChange={e => setPhoneEdit({ ...phoneEdit, phone: e.target.value })} />
          </label>
          <div className="modal-actions">
            <button type="button" className="button button-secondary" onClick={() => setPhoneEdit(null)}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={staffActionBusy === phoneEdit.id}>{staffActionBusy === phoneEdit.id ? 'Saving…' : 'Save phone'}</button>
          </div>
        </form>
      </div>}

      {securityCredentials && <div className="modal-backdrop" role="presentation">
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="security-credentials-title">
          <div className="modal-heading">
            <div>
              <span className="eyebrow">{(securityCredentials.title || 'Account ready').toUpperCase()}</span>
              <h2 id="security-credentials-title">Temporary sign-in details</h2>
              <p>Give these details directly to {securityCredentials.fullName}. The temporary password will not be shown again after this dialog is closed.</p>
            </div>
            <button type="button" className="icon-button" onClick={() => setSecurityCredentials(null)} aria-label="Close credentials"><X size={19} /></button>
          </div>
          <label>Phone number (used to sign in)
            <input readOnly value={formatPhone(securityCredentials.phone)} />
          </label>
          <label>Temporary password
            <input readOnly value={securityCredentials.temporaryPassword} />
          </label>
          <div className="modal-note"><AlertCircle size={15} /> {securityCredentials.resident
            ? 'They sign in on the login page with this phone number and the temporary password (capital letters or small, either works), then choose their own password of at least 8 letters and numbers.'
            : 'They sign in on the normal login page with this phone number and the temporary password, then choose their own password (at least 12 characters with uppercase, lowercase and a number).'}</div>
          <div className="modal-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                const credentials = `Phone: ${formatPhone(securityCredentials.phone)}\nTemporary password: ${securityCredentials.temporaryPassword}`
                const copyFallback = () => {
                  const area = document.createElement('textarea')
                  area.value = credentials
                  area.setAttribute('readonly', '')
                  area.style.position = 'fixed'
                  area.style.opacity = '0'
                  area.style.pointerEvents = 'none'
                  document.body.appendChild(area)
                  area.select()
                  area.setSelectionRange(0, area.value.length)

                  let copied = false
                  try {
                    copied = document.execCommand('copy')
                  } catch {
                    // Leave copied as false; the fallback message below applies.
                  }

                  area.remove()
                  if (copied) {
                    notify('Credentials copied. Share them securely.')
                  } else {
                    notify('Copy failed. Select the phone and password fields and copy them separately.')
                  }
                }

                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(credentials)
                    .then(() => notify('Credentials copied. Share them securely.'))
                    .catch(copyFallback)
                } else {
                  copyFallback()
                }
              }}
            >Copy credentials</button>
            <button type="button" className="button button-primary" onClick={() => setSecurityCredentials(null)}>Close securely</button>
          </div>
        </section>
      </div>}

      {modal && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setModal('') }}><form className="modal" onSubmit={saveForm}>
        <div className="modal-heading"><div><span className="eyebrow">IREPO ESTATE REGISTER</span><h2>Add {modal.toLowerCase()}</h2><p>Enter the record details below.</p></div><button type="button" className="icon-button" onClick={() => setModal('')}><X size={19} /></button></div>
        {modal === 'Building' && <>
          <label>
            Active street
            <input
              readOnly
              value={
                buildingFormSetting?.street_status === 'in_progress' && buildingFormStreet
                  ? `${buildingFormStreet.street_code} — ${buildingFormStreet.street_name}`
                  : 'No active street in progress'
              }
            />
            <small>The zone administrator controls which street is active.</small>
          </label>
          <label>Physical house number
            <input
              placeholder="e.g. 12 or House 12A"
              value={form.physicalHouseNumber || ''}
              onChange={e => setForm({ ...form, physicalHouseNumber: e.target.value })}
            />
          </label>
          <label>Building name
            <input
              placeholder="Optional building name"
              value={form.buildingName || ''}
              onChange={e => setForm({ ...form, buildingName: e.target.value })}
            />
          </label>
        </>}

        {modal === 'Property' && <>
          <label>Building *
            <select required autoFocus value={form.buildingId || ''} onChange={e => setForm({ ...form, buildingId: e.target.value })}>
              <option value="">Select the building</option>
              {buildings.filter(item => item.zone === form.zone && item.status !== 'rejected').map(item => <option key={item.id} value={item.id}>{buildingLabel(item)}</option>)}
            </select>
            <small>{buildings.some(item => item.zone === form.zone && item.status !== 'rejected') ? 'Every home must be in a registered building so residents can be traced to it.' : 'No buildings in this zone yet. Register it first on the Buildings page.'}</small>
          </label>
          <label>Flat / unit<input placeholder="e.g. Flat 2, Shop 4 — leave empty if the whole building is one home" value={form.unitLabel || ''} onChange={e => setForm({ ...form, unitLabel: e.target.value })} /></label>
          {form.buildingId && <p className="form-preview">Address: <strong>{buildingAddress(buildings.find(item => item.id === form.buildingId), form.unitLabel)}</strong></p>}
          <label>Property type<select value={form.type || 'Residential'} onChange={e => setForm({ ...form, type: e.target.value })}>{['Residential', 'Shop', 'Church', 'Factory', 'Mixed-use', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>
          <label>Landlord / registered owner *<input required placeholder="Full name or organisation" value={form.owner || ''} onChange={e => setForm({ ...form, owner: e.target.value })} /></label>
        </>}
        {(modal === 'Resident' || modal === 'Landlord / Tenant') && <>
          <label>Full name *<input required autoFocus placeholder="Enter full name" value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label>Person type<select value={form.role || (modal === 'Landlord / Tenant' ? 'Landlord' : 'Resident')} onChange={e => setForm({ ...form, role: e.target.value })}>{['Resident', 'Landlord', 'Tenant', 'Shop owner', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>
          <label>Phone number<input placeholder="e.g. 0803 000 0000" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
          <label>
            Occupation
            <input
              placeholder="e.g. Teacher, Engineer, Trader"
              value={form.occupation || ''}
              onChange={e => setForm({ ...form, occupation: e.target.value })}
            />
          </label>
          <label>
            Employment status
            <select
              value={form.employmentStatus || ''}
              onChange={e => setForm({ ...form, employmentStatus: e.target.value })}
            >
              <option value="">Select employment status</option>
              <option value="Employed">Employed</option>
              <option value="Self-employed">Self-employed</option>
              <option value="Unemployed">Unemployed</option>
              <option value="Student">Student</option>
              <option value="Retired">Retired</option>
              <option value="Other">Other</option>
              <option value="Prefer not to say">Prefer not to say</option>
            </select>
          </label>
          <label>
            Skills / Services
            <textarea
              placeholder="e.g. Plumbing, tailoring, catering"
              value={form.skillsServices || ''}
              onChange={e => setForm({ ...form, skillsServices: e.target.value })}
            />
          </label>
          <label><input type="checkbox" checked={form.jobOpportunitiesOptIn === true} onChange={e => setForm({ ...form, jobOpportunitiesOptIn: e.target.checked })} /> I would like to hear about estate job opportunities</label>
          <label>Building / property *<select required value={form.property || ''} onChange={e => setForm({ ...form, property: e.target.value })}><option value="">Select the home</option>{properties.filter(item => item.zone === form.zone).map(item => <option key={item.id} value={item.code} disabled={!item.buildingId}>{item.code} — {item.address}{item.buildingId ? '' : ' (no building yet)'}</option>)}</select><small>Homes without a building can't take residents. An administrator can assign the building on the Properties page.</small></label>
        </>}
        {modal === 'Household' && <>
          <label>Building / property *
            <select required value={form.property || ''} onChange={e => setForm({ ...form, property: e.target.value })}>
              <option value="">Select a property</option>
              {properties.filter(item => item.zone === form.zone).map(item => (
                <option key={item.id} value={item.id}>{item.code} — {item.address}</option>
              ))}
            </select>
          </label>
          <label>Occupancy type *
            <select required value={form.occupancyType || 'owner_occupied'} onChange={e => setForm({ ...form, occupancyType: e.target.value })}>
              <option value="owner_occupied">Owner occupied</option>
              <option value="tenant_occupied">Tenant occupied</option>
              <option value="mixed">Mixed (owners and tenants)</option>
              <option value="vacant">Vacant</option>
            </select>
          </label>
          <label>Household size *
            <input required type="number" min="1" step="1" value={form.size ?? 1} onChange={e => setForm({ ...form, size: e.target.value })} />
          </label>
          <label>Notes
            <textarea placeholder="Optional household notes" value={form.notes || ''} onChange={e => setForm({ ...form, notes: e.target.value })} />
          </label>
        </>}
        {modal === 'Vehicle' && (() => {
          const homes = properties.filter(item => item.zone === form.zone)
          const chosenHome = homes.find(item => item.code === form.property)
          const people = chosenHome ? residents.filter(item => item.property === chosenHome.code && item.rawStatus !== 'rejected') : []
          const building = chosenHome ? buildingsById[chosenHome.buildingId] : null
          return <>
            <label>Home *<select required autoFocus value={form.property || ''} onChange={e => setForm({ ...form, property: e.target.value, residentId: '' })}><option value="">Select the home</option>{homes.map(item => <option key={item.id} value={item.code}>{item.code} — {buildingAddress(buildingsById[item.buildingId], item.unitLabel) || item.address}</option>)}</select>{building && <small>Building {building.code}{building.name ? ` · ${building.name}` : ''}</small>}</label>
            <label>Driver / owner *<select required disabled={!chosenHome} value={form.residentId || ''} onChange={e => setForm({ ...form, residentId: e.target.value })}><option value="">{chosenHome ? (people.length ? 'Select the resident' : 'No residents in this home yet') : 'Choose the home first'}</option>{people.map(item => <option key={item.id} value={item.id}>{item.name} · {item.role}</option>)}</select><small>The car is linked to this person. They drive in with their normal gate pass.</small></label>
            <label>Number plate *<input required placeholder="e.g. KJA-123-XY" value={form.plate || ''} onChange={e => setForm({ ...form, plate: e.target.value.toUpperCase() })} className="plate-input" /></label>
            <div className="form-row">
              <label>Type<select value={form.type || 'Car'} onChange={e => setForm({ ...form, type: e.target.value })}>{['Car', 'SUV', 'Motorcycle', 'Van', 'Bus', 'Truck', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>
              <label>Colour<input placeholder="e.g. Silver" value={form.colour || ''} onChange={e => setForm({ ...form, colour: e.target.value })} /></label>
            </div>
            <label>Make and model<input placeholder="e.g. Toyota Camry" value={form.make || ''} onChange={e => setForm({ ...form, make: e.target.value })} /></label>
          </>
        })()}
        {modal === 'Staff member' && <>
          <label>Full name *<input required autoFocus placeholder="Staff member name" value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label>Staff entry type
            <select
              value={form.staffType || 'record_only'}
              onChange={e => setForm({
                ...form,
                staffType: e.target.value,
                ...(e.target.value === 'security_account' ? { role: 'Security Officer' } : {})
              })}
            >
              <option value="record_only">Staff record only (no login)</option>
              <option value="account">Staff account (signs in with phone number)</option>
              <option value="security_account">Security account (signs in with phone number)</option>
            </select>
          </label>
{form.staffType === 'account' && <label>Email address (optional)
            <input type="email" autoComplete="email" placeholder="staff@example.com" value={form.email || ''} onChange={e => setForm({ ...form, email: e.target.value })} />
          </label>}
          {form.staffType === 'security_account' && <>
            <label>Security rank *
              <select
                value={form.securityRank || 'officer'}
                onChange={e => setForm({ ...form, securityRank: e.target.value })}
              >
                <option value="officer">Security Officer</option>
                {currentRole === 'central_admin' && <option value="chief">Chief Security Officer</option>}
              </select>
            </label>
            <small>A temporary password is generated. The officer signs in with their phone number and works estate-wide, with no census-zone assignment.</small>
          </>}
          <label>Staff role<select value={form.role || 'Census Officer'} onChange={e => setForm({ ...form, role: e.target.value })} disabled={form.staffType === 'security_account' || !['central_admin', 'zone_admin'].includes(currentRole)}>{(currentRole === 'central_admin' ? ['Zone Admin', 'Census Officer', 'Security Officer'] : ['Census Officer', 'Security Officer']).map(t => <option key={t}>{t}</option>)}</select></label>
          <label>{['account', 'security_account'].includes(form.staffType) ? 'Phone number * (used to sign in)' : 'Phone number'}<input required={['account', 'security_account'].includes(form.staffType)} type="tel" inputMode="tel" placeholder="e.g. 0803 123 4567" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
        </>}
        {!(modal === 'Staff member' && currentRole === 'zone_admin') &&
          !(['Resident', 'Landlord / Tenant', 'Household'].includes(modal) &&
            ['zone_admin', 'census_officer'].includes(currentRole)) && (
          <label>Estate zone<select
            value={form.zone || ''}
            onChange={e => setForm({ ...form, zone: e.target.value })}
            required
          >
            {(modal === 'Staff member'
              ? availableZones.map(item => item.name)
              : ['Zone A', 'Zone B', 'Zone C', 'Zone D']
            ).map(name => <option key={name} value={name}>{name}</option>)}
          </select></label>
        )}
        <div className="modal-note"><AlertCircle size={15} /> {modal === 'Staff member' ? (form.staffType === 'account' ? 'A login is created with a temporary password. They sign in with their phone number.' : form.staffType === 'security_account' ? 'A security login is created without an email invitation. The officer must change the temporary password at first sign-in.' : 'This saves a staff directory entry only. No email or login account is required, and it does not grant access to the system.') : 'Check the save confirmation to see whether this record was saved to Supabase or only to this browser.'}</div>
        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setModal('')}>Cancel</button><button type="submit" className="button button-primary" disabled={saving}><Plus size={16} /> {saving ? 'Saving…' : 'Save record'}</button></div>
      </form></div>}
    </div>
  )
}



export default App
