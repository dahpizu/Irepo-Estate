import { useEffect, useMemo, useState } from 'react'
import {
  LayoutDashboard, House, Users, Car, Store, ShieldCheck,
  ClipboardCheck, Search, Bell, Plus, Menu, X, ChevronDown,
  MapPin, Building2, UserRound, Clock, Download, Filter,
  CheckCircle2, AlertCircle, LogOut, Settings, QrCode,
  ArrowUpRight, Activity, Church, Factory, Pencil, Trash2
} from 'lucide-react'
import './App.css'
import { supabase } from './lib/supabase'

const zones = ['All Zones', 'Zone A', 'Zone B', 'Zone C', 'Zone D']

const initialProperties = [
  { id: 1, code: 'IRE-A-001', address: '12 Unity Crescent', zone: 'Zone A', type: 'Residential', owner: 'Adebayo Williams', status: 'Approved', residents: 4 },
  { id: 2, code: 'IRE-A-002', address: '14 Unity Crescent', zone: 'Zone A', type: 'Residential', owner: 'Fatima Ibrahim', status: 'Approved', residents: 3 },
  { id: 3, code: 'IRE-B-001', address: '8 Community Road', zone: 'Zone B', type: 'Shop', owner: 'Chinedu Okafor', status: 'Pending', residents: 2 },
  { id: 4, code: 'IRE-B-002', address: '10 Community Road', zone: 'Zone B', type: 'Mixed-use', owner: 'Grace Adeola', status: 'Approved', residents: 5 },
  { id: 5, code: 'IRE-C-001', address: '5 Garden Avenue', zone: 'Zone C', type: 'Church', owner: 'Estate Records', status: 'Pending', residents: 0 },
  { id: 6, code: 'IRE-D-001', address: '2 Industrial Close', zone: 'Zone D', type: 'Factory', owner: 'Ola Industries', status: 'Draft', residents: 8 },
]

const initialResidents = [
  { id: 1, name: 'Adebayo Williams', property: 'IRE-A-001', zone: 'Zone A', role: 'Landlord', phone: '0803 000 1001', status: 'Approved' },
  { id: 2, name: 'Fatima Ibrahim', property: 'IRE-A-002', zone: 'Zone A', role: 'Tenant', phone: '0803 000 1002', status: 'Approved' },
  { id: 3, name: 'Chinedu Okafor', property: 'IRE-B-001', zone: 'Zone B', role: 'Shop owner', phone: '0803 000 1003', status: 'Pending' },
  { id: 4, name: 'Grace Adeola', property: 'IRE-B-002', zone: 'Zone B', role: 'Landlord', phone: '0803 000 1004', status: 'Approved' },
]

const initialStaff = [
  { id: 1, name: 'Estate Administrator', role: 'Central Admin', zone: 'All Zones', phone: '0800 000 0001', status: 'Active' },
  { id: 2, name: 'Zone A Administrator', role: 'Zone Admin', zone: 'Zone A', phone: '0800 000 0002', status: 'Active' },
  { id: 3, name: 'Zone B Administrator', role: 'Zone Admin', zone: 'Zone B', phone: '0800 000 0003', status: 'Active' },
  { id: 4, name: 'Gate Security Officer', role: 'Security Officer', zone: 'Zone A', phone: '0800 000 0004', status: 'Active' },
]

const navGroups = [
  { label: 'OVERVIEW', items: [{ id: 'Dashboard', icon: LayoutDashboard }, { id: 'Properties', icon: House }, { id: 'Buildings', icon: Building2 }, { id: 'Residents', icon: Users }, { id: 'Households', icon: Users }, { id: 'Vehicles', icon: Car }] },
  { label: 'MANAGEMENT', items: [{ id: 'Street Management', icon: Building2 }, { id: 'Census Campaigns', icon: ClipboardCheck }, { id: 'Staff & Security', icon: ShieldCheck }, { id: 'Approvals', icon: ClipboardCheck }, { id: 'Access Logs', icon: Activity }] },
]

function readSaved(key, fallback) {
  try {
    const value = localStorage.getItem(`irepo-${key}`)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}

function App() {
  useEffect(() => {
    console.log('IREPO App mounted')

    return () => {
      console.log('IREPO App unmounted')
    }
  }, [])

  const [page, setPage] = useState(() => {
    try {
      return sessionStorage.getItem('irepo-current-page') || 'Dashboard'
    } catch {
      return 'Dashboard'
    }
  })
  const [mobileMenu, setMobileMenu] = useState(false)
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
  const [currentRole, setCurrentRole] = useState('')
  const [currentFullName, setCurrentFullName] = useState('')
  const [currentZoneId, setCurrentZoneId] = useState(null)
  const [availableZones, setAvailableZones] = useState([])
  const [availableStreets, setAvailableStreets] = useState([])
  const [censusSettings, setCensusSettings] = useState([])
  const [selectedStreetByZone, setSelectedStreetByZone] = useState({})
  const [censusSettingsLoading, setCensusSettingsLoading] = useState(false)
  const [censusSettingsError, setCensusSettingsError] = useState('')
  const [streetActionLoading, setStreetActionLoading] = useState(false)
  const [modal, setModal] = useState('')
  const [notice, setNotice] = useState('')
  const [securityCredentials, setSecurityCredentials] = useState(null)
  const [form, setForm] = useState({})
  const [cloudPropertiesLoaded, setCloudPropertiesLoaded] = useState(false)
  const [cloudPropertyError, setCloudPropertyError] = useState('')
  const [cloudPropertyCount, setCloudPropertyCount] = useState(null)
  const [cloudResidentsLoaded, setCloudResidentsLoaded] = useState(false)
  const [cloudResidentError, setCloudResidentError] = useState('')
  const [cloudVehiclesLoaded, setCloudVehiclesLoaded] = useState(false)
  const [cloudVehicleError, setCloudVehicleError] = useState('')

  useEffect(() => {
    if (currentRole === 'security_officer' && page !== 'Dashboard') {
      setPage('Dashboard')
      setSearch('')
      return
    }

    if (!currentRole) return

    try {
      sessionStorage.setItem('irepo-current-page', page)
    } catch {
      // Page restoration is optional if browser storage is unavailable.
    }
  }, [currentRole, page])


  useEffect(() => {
    if (!supabase) {
      setCensusSettings([])
      return
    }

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
    let requestNumber = 0

    async function loadCurrentRole() {
      const thisRequest = ++requestNumber

      const { data: authData, error: authError } =
        await supabase.auth.getUser()

      if (cancelled || thisRequest !== requestNumber) return

      if (authError || !authData.user) {
        setCurrentRole('')
        setCurrentFullName('')
        setCurrentZoneId(null)
        return
      }

      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('full_name, role, active, zone_id')
        .eq('id', authData.user.id)
        .single()

      if (cancelled || thisRequest !== requestNumber) return

      if (profileError || !profile || profile.active !== true) {
        console.error(
          'Could not verify an active staff profile:',
          profileError?.message || 'Profile inactive or missing'
        )
        setCurrentRole('')
        setCurrentFullName('')
        setCurrentZoneId(null)
        return
      }

      setCurrentRole(profile.role || '')
      setCurrentFullName(profile.full_name || '')
      setCurrentZoneId(profile.zone_id || null)
    }

    loadCurrentRole()

    const { data: authListener } = supabase.auth.onAuthStateChange(() => {
      loadCurrentRole()
    })

    return () => {
      cancelled = true
      authListener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!supabase) {
      setAvailableStreets([])
      return
    }

    let cancelled = false

    async function loadAvailableStreets() {
      const { data, error } = await supabase
        .from('streets')
        .select('id, zone_id, street_name, street_code, street_number')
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
    if (!supabase) {
      setAvailableZones([])
      return
    }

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
    if (!supabase || !['central_admin', 'zone_admin'].includes(currentRole)) {
      setStaff([])
      return
    }

    if (currentRole === 'zone_admin' && !currentZoneId) {
      setStaff([])
      return
    }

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
        phone: profile.phone || '',
        status: profile.active ? 'Active' : 'Inactive',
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
          .map(({ createdAt, ...record }) => record)
      )
    }

    loadCloudStaff()

    return () => {
      cancelled = true
    }
  }, [currentRole, currentZoneId])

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
        .select('id, property_code, address, property_name, property_type, status, zone_id')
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
        .select('id, zone_id, property_id, full_name, phone, resident_type, occupation, employment_status, skills_services, job_opportunities_opt_in, status, created_at')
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
        name: item.full_name,
        property: propertyCodes[item.property_id] || 'Unknown property',
        zone: zoneNames[item.zone_id] || 'Unknown Zone',
        role: roleLabels[item.resident_type] || item.resident_type,
        phone: item.phone || '',
        occupation: item.occupation || '',
        employmentStatus: item.employment_status || '',
        skillsServices: item.skills_services || '',
        jobOpportunitiesOptIn: item.job_opportunities_opt_in ?? false,
        status: statusLabels[item.status] || item.status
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
        .select('id, zone_id, resident_id, plate_number, vehicle_type, status, qr_token, created_at')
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
        { data: zoneRows, error: zoneError }
      ] = await Promise.all([
        supabase.from('residents').select('id, full_name, property_id'),
        supabase.from('properties').select('id, property_code'),
        supabase.from('zones').select('id, name')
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
          property: property?.property_code || 'Property unavailable',
          zone: zoneById[item.zone_id] || 'Unknown Zone',
          type: typeLabels[String(item.vehicle_type).toLowerCase()] || item.vehicle_type,
          status: statusLabels[String(item.status).toLowerCase()] || item.status,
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

    if (!supabase || !['central_admin', 'zone_admin'].includes(currentRole)) {
      setBuildingApprovalItems([])
      setBuildingApprovalLoading(false)
      return
    }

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
  }, [page, currentRole, currentZoneId, buildings])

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
    `${item.plate} ${item.owner} ${item.property}`.toLowerCase().includes(search.toLowerCase())
  ), [vehicles, zone, search])

  const filteredStaff = useMemo(() => {
    const query = search.trim().toLowerCase()

    return staff.filter(member => {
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
  }, [staff, search, staffRoleFilter, staffZoneFilter])

  function notify(message) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3500)
  }

  async function handleSignOut() {
    if (!supabase) {
      notify('Supabase is not configured.')
      return
    }

    const { error } = await supabase.auth.signOut()

    if (error) {
      notify(`Sign out failed: ${error.message}`)
      return
    }

    setCurrentRole('')
    setCurrentZoneId(null)
    notify('You have been signed out.')
  }

  async function testBuildingSubmission() {
    if (!supabase) {
      notify('Supabase is not configured.')
      return
    }

    if (
      currentRole !== 'zone_admin' ||
      currentZoneId !== '73bc4d17-4971-4187-9814-875229e2c636'
    ) {
      notify('Sign in as the Zone A Administrator to run this test.')
      return
    }

    const { data, error } = await supabase.rpc(
      'submit_building_for_review',
      {
        p_building_id: '3e51fd3c-0316-4962-a95b-3e926e0b67f8'
      }
    )

    if (error) {
      console.error('Building submission test failed:', error)
      notify(`Submission failed: ${error.message}`)
      return
    }

    notify(`Test building submitted. Submission ID: ${data}`)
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

    const { data, error } = await supabase.rpc('submit_building_for_review', {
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

  async function saveForm(event) {
    event.preventDefault()
    const id = Date.now()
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
      if (!form.address?.trim() || !form.owner?.trim()) {
        return notify('Enter the property address and owner.')
      }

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
          address: form.address.trim(),
          property_name: form.owner.trim(),
          property_type: databasePropertyType,
          status: 'pending_zone',
          created_by: (await supabase.auth.getUser()).data.user?.id
        })
        .select('id, property_code, address, property_name, property_type, status, zone_id')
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
      if (!form.plate?.trim()) {
        return notify('Enter the vehicle plate number.')
      }
      if (!form.owner?.trim()) {
        return notify('Enter the vehicle owner name.')
      }
      if (!form.property?.trim()) {
        return notify('Enter the property code.')
      }
      if (!supabase) {
        return notify('Supabase is not configured. Vehicle was not saved.')
      }

      const { data: userData, error: userError } =
        await supabase.auth.getUser()

      if (userError || !userData.user) {
        return notify('Your session could not be verified. Please sign in again.')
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
        .select('id, property_code, zone_id')
        .eq('property_code', form.property.trim())
        .eq('zone_id', zoneRow.id)
        .single()

      if (propertyError || !propertyRow) {
        return notify('Property not found in the selected zone. Check its property code.')
      }

      const { data: residentRows, error: residentError } = await supabase
        .from('residents')
        .select('id, full_name')
        .eq('property_id', propertyRow.id)
        .eq('zone_id', zoneRow.id)

      if (residentError) {
        return notify(`Could not verify the vehicle owner: ${residentError.message}`)
      }

      const normalizeResidentName = value =>
        String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()

      const matchingResidents = (residentRows || []).filter(
        resident => normalizeResidentName(resident.full_name) ===
          normalizeResidentName(form.owner)
      )

      if (matchingResidents.length === 0) {
        const visibleNames = (residentRows || [])
          .map(resident => resident.full_name)
          .filter(Boolean)

        if (visibleNames.length === 0) {
          return notify('No residents are visible under this property and zone. Check resident access and the saved property assignment.')
        }

        return notify(`Owner name did not match. Residents visible under this property: ${visibleNames.join(', ')}`)
      }

      if (matchingResidents.length > 1) {
        return notify('More than one resident has this name under the property. Please resolve the duplicate names before registering the vehicle.')
      }

      const residentRow = matchingResidents[0]

      const vehicleTypes = {
        'Car': 'car',
        'SUV': 'suv',
        'Motorcycle': 'motorcycle',
        'Van': 'van',
        'Bus': 'bus',
        'Truck': 'truck',
        'Other': 'other'
      }

      const { data: savedVehicle, error: saveError } = await supabase
        .from('vehicles')
        .insert({
          zone_id: zoneRow.id,
          resident_id: residentRow.id,
          plate_number: form.plate.trim().toUpperCase(),
          vehicle_type: vehicleTypes[form.type || 'Car'] || 'car',
          status: 'draft',
          created_by: userData.user.id
        })
        .select('id, zone_id, resident_id, plate_number, vehicle_type, status, qr_token')
        .single()

      if (saveError || !savedVehicle) {
        return notify(`Vehicle was not saved to Supabase: ${saveError?.message || 'No record returned'}`)
      }

      setVehicles(old => [{
        id: savedVehicle.id,
        plate: savedVehicle.plate_number,
        owner: residentRow.full_name,
        property: propertyRow.property_code,
        zone: zoneRow.name,
        type: form.type || 'Car',
        status: savedVehicle.status === 'draft' ? 'Pending' : savedVehicle.status,
        qrToken: savedVehicle.qr_token
      }, ...old.filter(item => item.id !== savedVehicle.id)])

      setModal('')
      setForm({})
      notify('Vehicle saved to Supabase successfully.')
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
          return notify('Choose Security Officer to create a username-based security account.')
        }

        const rank = form.securityRank || 'officer'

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
          phone: securityStaff.phone || '',
          status: securityStaff.active ? 'Active' : 'Inactive'
        }, ...old.filter(item => item.id !== securityStaff.id)])

        setSecurityCredentials({
          username: securityStaff.username,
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

      if (!form.email?.trim()) {
        return notify('Enter an email address for the staff account invitation.')
      }

      const { data: result, error } = await supabase.functions.invoke(
        'create-staff-account',
        {
          body: {
            full_name: form.name.trim(),
            email: form.email.trim().toLowerCase(),
            phone: form.phone?.trim() || '',
            role: selectedRole,
            zone_name: selectedZone
          }
        }
      )

      if (error) {
        let message = error.message || 'The staff invitation failed.'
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
        phone: result.staff.phone || '',
        status: result.staff.active ? 'Active' : 'Inactive'
      }, ...old.filter(item => item.id !== result.staff.id)])

      setModal('')
      setForm({})
      notify('Staff profile saved and invitation sent.')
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

  const pageTitle = page === 'Staff & Security' ? 'Staff & Security' : page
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
    'Access Logs': 'Monitor recorded security and gate activity.'
  }[page] || ''

  const buildingFormZone = availableZones.find(item => item.name === form.zone)
  const buildingFormSetting = censusSettings.find(item => item.zone_id === buildingFormZone?.id)
  const buildingFormStreet = availableStreets.find(item => item.id === buildingFormSetting?.active_street_id)

  return (
    <div className="app-shell">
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
            {group.items.filter(item => currentRole === 'security_officer' ? item.id === 'Dashboard' : item.id !== 'Census Campaigns' || currentRole === 'central_admin').map(item => <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setSearch(''); setMobileMenu(false) }}>
              <item.icon size={18} strokeWidth={1.8} /><span>{item.id}</span>
              {item.id === 'Approvals' && approvals.length > 0 && <span className="nav-count">{approvals.length}</span>}
            </button>)}
          </div>)}
        </div>
        <div className="sidebar-bottom">
          <div className="demo-banner"><span className="status-dot" /><div><strong>Mixed data mode</strong><span>Some records may still be stored in this browser</span></div></div>
          {currentRole !== 'security_officer' && <button className="nav-item" onClick={() => notify('Authentication will be connected in the next stage.')}><Settings size={18} /><span>Settings</span></button>}
          <div className="profile"><div className="avatar">{currentInitials}</div><div><strong>{currentFullName || "Signed-in user"}</strong><span>{currentRoleLabel}</span></div><button type="button" className="profile-logout" aria-label="Sign out" title="Sign out" onClick={handleSignOut}><LogOut size={16} /></button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button className="icon-button menu-trigger" aria-label="Open menu" onClick={() => setMobileMenu(true)}><Menu size={21} /></button>
          <div className="breadcrumb">Irepo Estate <span>/</span> <strong>{page}</strong></div>
          <div className="topbar-right">
            <div className="sync-indicator"><span className="status-dot" /> Mixed data</div>
            {currentRole !== 'security_officer' && <button className="icon-button notification-button" aria-label="Notifications" onClick={() => { setPage('Approvals'); setMobileMenu(false) }}><Bell size={19} />{approvals.length > 0 && <i />}</button>}
            <div className="top-avatar">{currentInitials}</div>
          </div>
        </header>

        {currentRole !== 'security_officer' && <div style={{ margin: '12px 24px', padding: '12px 16px', borderRadius: '8px', background: (cloudPropertyError || cloudResidentError || cloudHouseholdError) ? '#fff1f0' : '#eef6ff', color: '#243b53', fontSize: '14px' }}>
          <div>
            <strong>Supabase properties: </strong>
            {!supabase
              ? 'Not configured'
              : cloudPropertyError
                ? `Unable to load: ${cloudPropertyError}`
                : !cloudPropertiesLoaded
                  ? 'Checking cloud database…'
                  : cloudPropertyCount === 0
                    ? 'No cloud property records found.'
                    : `${cloudPropertyCount} cloud property record(s) loaded.`}
          </div>
          <div style={{ marginTop: '6px' }}>
            <strong>Supabase residents: </strong>
            {!supabase
              ? 'Not configured'
              : cloudResidentError
                ? `Unable to load: ${cloudResidentError}`
                : !cloudResidentsLoaded
                  ? 'Checking cloud database…'
                  : `${residents.length} cloud resident record(s) loaded.`}
          </div>
          <div style={{ marginTop: '6px' }}>
            <strong>Supabase households: </strong>
            {!supabase
              ? 'Not configured'
              : cloudHouseholdError
                ? `Unable to load: ${cloudHouseholdError}`
                : !cloudHouseholdsLoaded
                  ? 'Checking cloud database…'
                  : `${households.length} cloud household record(s) loaded.`}
          </div>
          <div style={{ marginTop: '6px' }}>
            <strong>Supabase vehicles: </strong>
            {!supabase
              ? 'Not configured'
              : cloudVehicleError
                ? `Unable to load: ${cloudVehicleError}`
                : !cloudVehiclesLoaded
                  ? 'Checking cloud database…'
                  : `${vehicles.length} cloud vehicle record(s) loaded.`}
          </div>
        </div>}

        <div className="content">
          <div className="page-heading">
            <div><div className="eyebrow"><MapPin size={13} /> IREPO RESIDENTIAL ESTATE</div><h1>{pageTitle}</h1><p>{pageDescription}</p></div>
            <div className="heading-actions">
              {page !== 'Dashboard' && page !== 'Approvals' && page !== 'Access Logs' && <button className="button button-secondary" onClick={exportCsv}><Download size={16} /> Export CSV</button>}
              {['Properties', 'Residents', 'Households', 'Vehicles', 'Staff & Security'].includes(page) && <button className="button button-primary" onClick={() => openForm(page === 'Properties' ? 'Property' : page === 'Residents' ? 'Resident' : page === 'Households' ? 'Household' : page === 'Vehicles' ? 'Vehicle' : 'Staff member')}><Plus size={17} /> Add {page === 'Properties' ? 'property' : page === 'Residents' ? 'person' : page === 'Households' ? 'household' : page === 'Vehicles' ? 'vehicle' : 'staff'}</button>}
              {page === 'Dashboard' && <button className="button button-primary" onClick={() => openForm('Property')}><Plus size={17} /> Register property</button>}

              {page === 'Buildings' && <button type="button" className="button button-primary" onClick={() => openForm('Building')}><Plus size={17} /> Register Building</button>}
              {page === 'Buildings' && <button type="button" className="button button-secondary" onClick={testBuildingSubmission}>Test Building Submission</button>}
            </div>
          </div>

          {page !== 'Dashboard' && page !== 'Approvals' && page !== 'Access Logs' && page !== 'Census Campaigns' && <div className="toolbar">
            <div className="search-box"><Search size={17} /><input placeholder={`Search ${page.toLowerCase()}...`} value={search} onChange={e => setSearch(e.target.value)} /></div>
            <div className="select-wrap"><Filter size={15} /><select value={zone} onChange={e => setZone(e.target.value)}>{zones.map(z => <option key={z}>{z}</option>)}</select><ChevronDown size={14} /></div>
          </div>}

          {page === 'Dashboard' && (currentRole === 'security_officer' ? (
            <section className="panel data-panel">
              <div className="panel-heading">
                <div>
                  <h2>Security Operations</h2>
                  <p>Welcome, {currentFullName || 'Security Officer'}.</p>
                </div>
                <span className="count-pill">Security role</span>
              </div>
              <div className="role-notice">
                <ShieldCheck size={20} />
                <span>
                  <strong>Security workspace</strong>
                  <br />
                  Your account is assigned to estate security. Census records and administrative tools are not available in this workspace.
                </span>
              </div>
              <div className="empty-state">
                <QrCode size={28} />
                <p>Live gate verification is not connected yet.</p>
                <small>QR scanning, visitor check-in and live gate transaction records are still under development. Do not use this screen as proof of a live security check.</small>
              </div>
            </section>
          ) : <>
            <div className="stats-grid">{counts.map(card => <div className="stat-card" key={card.label}>
              <div className="stat-top"><span>{card.label}</span><div className={`stat-icon ${card.color}`}><card.icon size={19} /></div></div>
              <div className="stat-value">{card.value.toLocaleString()}</div><div className="stat-note">{card.note}</div>
            </div>)}</div>
            <div className="dashboard-grid">
              <section className="panel zone-panel"><div className="panel-heading"><div><h2>Zone census progress</h2><p>Approval status across the four estate zones</p></div><button className="text-button" onClick={() => setPage('Properties')}>View records <ArrowUpRight size={15} /></button></div>
                <div className="zone-list">{zoneStats.map((item, index) => <div className="zone-row" key={item.name}><div className={`zone-badge zone-${index}`}>{String.fromCharCode(65 + index)}</div><div className="zone-details"><div className="zone-line"><strong>{item.name}</strong><span>{item.approved} of {item.total} approved</span></div><div className="progress-track"><div className="progress-fill" style={{ width: `${item.percent}%` }} /></div></div><span className="zone-percent">{item.percent}%</span></div>)}</div>
                <div className="panel-footnote"><AlertCircle size={15} /> Sample figures are for demonstration only.</div>
              </section>
              <section className="panel approval-panel"><div className="panel-heading"><div><h2>Pending approvals</h2><p>Items requiring administrator review</p></div><span className="count-pill">{approvals.length} pending</span></div>
                {approvals.length ? <div className="approval-list">{approvals.slice(0, 4).map(item => <div className="approval-row" key={item.id}><div className="approval-icon"><ClipboardCheck size={18} /></div><div className="approval-info"><strong>{item.title}</strong><span>{item.subtitle}</span><small><Clock size={12} /> {item.stage}</small></div></div>)}</div> : <div className="empty-state"><CheckCircle2 size={28} /><p>No pending approvals</p></div>}
                <button className="button button-secondary full-button" onClick={() => setPage('Approvals')}>Review approval queue <ArrowUpRight size={15} /></button>
              </section>
            </div>
            <section className="panel recent-panel"><div className="panel-heading"><div><h2>Recently registered properties</h2><p>Latest property census records</p></div><button className="text-button" onClick={() => setPage('Properties')}>View all <ArrowUpRight size={15} /></button></div><PropertyTable items={[...properties].slice(-4).reverse()} onDelete={removeProperty} compact /></section>
            <div className="disclaimer"><AlertCircle size={16} /><span><strong>Demo environment:</strong> Records are saved locally in this browser only. Authentication, cloud database synchronisation and live gate verification have not been connected yet.</span></div>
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

          {page === 'Census Campaigns' && <CensusCampaigns currentRole={currentRole} availableZones={availableZones} notify={notify} />}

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

          {page === 'Properties' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Property register</h2><p>{filteredProperties.length} records found</p></div><span className="count-pill">4 zones</span></div><PropertyTable items={filteredProperties} onDelete={removeProperty} /></section>}

          {page === 'Residents' && <section className="panel data-panel"><div className="panel-heading"><div><h2>People register</h2><p>{filteredResidents.length} residents, landlords and tenants</p></div></div><div className="table-scroll"><table><thead><tr><th>PERSON</th><th>PROPERTY</th><th>ZONE</th><th>ROLE</th><th>PHONE</th><th>STATUS</th></tr></thead><tbody>{filteredResidents.map(p => <tr key={p.id}><td><div className="person-cell"><div className="mini-avatar"><UserRound size={15} /></div><strong>{p.name}</strong></div></td><td className="code-cell">{p.property}</td><td>{p.zone}</td><td>{p.role}</td><td>{p.phone}</td><td><Status value={p.status} /></td></tr>)}</tbody></table>{filteredResidents.length === 0 && <Empty />}</div></section>}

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

          {page === 'Vehicles' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Vehicle register</h2><p>{filteredVehicles.length} registered vehicles</p></div></div><div className="table-scroll"><table><thead><tr><th>NUMBER PLATE</th><th>OWNER</th><th>PROPERTY</th><th>ZONE</th><th>TYPE</th><th>STATUS</th><th>QR</th></tr></thead><tbody>{filteredVehicles.map(v => <tr key={v.id}><td className="plate-cell">{v.plate}</td><td>{v.owner}</td><td className="code-cell">{v.property}</td><td>{v.zone}</td><td>{v.type}</td><td><Status value={v.status} /></td><td><button className="icon-button small-icon" onClick={() => notify('Live QR token generation is planned for the security module.')} aria-label="QR code"><QrCode size={17} /></button></td></tr>)}</tbody></table>{filteredVehicles.length === 0 && <Empty />}</div></section>}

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
          </div><div className="table-scroll"><table><thead><tr><th>STAFF MEMBER</th><th>ROLE</th><th>ZONE</th><th>PHONE</th><th>STATUS</th></tr></thead><tbody>{filteredStaff.map(s => <tr key={s.id}><td><div className="person-cell"><div className="mini-avatar"><ShieldCheck size={15} /></div><strong>{s.name}</strong></div></td><td>{s.role}</td><td>{s.zone}</td><td>{s.phone}</td><td><Status value={s.status} /></td></tr>)}</tbody></table>{filteredStaff.length === 0 && <Empty />}</div><div className="role-notice"><ShieldCheck size={17} /><span><strong>Role structure:</strong> Staff accounts are loaded from Supabase. Zone Admins can create Census Officer and Security Officer accounts only within their own zone; Central Admins can also create Zone Admin accounts.</span></div></section>}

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

          {page === 'Approvals' && <section className="panel data-panel">
            <div className="panel-heading">
              <div>
                <h2>Building submissions</h2>
                <p>Building records awaiting an authorised administrator's decision</p>
              </div>
              <span className="count-pill">{buildingApprovalItems.length} pending</span>
            </div>

            {buildingApprovalError ? (
              <div className="empty-state">
                <AlertCircle size={24} />
                <p>Building submissions could not be loaded.</p>
                <small>{buildingApprovalError}</small>
              </div>
            ) : buildingApprovalLoading ? (
              <div className="empty-state">
                <p>Loading building submissions from Supabase…</p>
              </div>
            ) : buildingApprovalItems.length ? (
              <div className="approval-page-list">
                {buildingApprovalItems.map(item => {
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

          {page === 'Access Logs' && <section className="panel data-panel"><div className="panel-heading"><div><h2>Gate access activity</h2><p>Illustrative access events for the security module</p></div><span className="count-pill">Sample data</span></div><div className="table-scroll"><table><thead><tr><th>TIME</th><th>GATE</th><th>EVENT</th><th>REFERENCE</th><th>RESULT</th></tr></thead><tbody><tr><td>Today, 08:42</td><td>Vehicle gate</td><td>Resident vehicle entry</td><td className="code-cell">ABC-123-XY</td><td><Status value="Approved" /></td></tr><tr><td>Today, 09:15</td><td>Pedestrian gate</td><td>Visitor check-in</td><td className="code-cell">VIS-DEMO-001</td><td><Status value="Pending" /></td></tr><tr><td>Today, 10:03</td><td>Vehicle gate</td><td>Vehicle registration check</td><td className="code-cell">KJA-456-AB</td><td><Status value="Approved" /></td></tr></tbody></table></div><div className="role-notice"><AlertCircle size={17} /><span>These are fictional demonstration entries. Live QR scanning, visitor invitations and auditable gate transactions are not enabled yet.</span></div></section>}

          <footer className="footer"><span>© 2026 Irepo Estate Management</span><span>Estate Census & Security System <span className="footer-separator">·</span> Stage 1</span></footer>
        </div>
      </main>

      {notice && <div className="toast"><CheckCircle2 size={18} />{notice}</div>}

      {securityCredentials && <div className="modal-backdrop" role="presentation">
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="security-credentials-title">
          <div className="modal-heading">
            <div>
              <span className="eyebrow">SECURITY ACCOUNT CREATED</span>
              <h2 id="security-credentials-title">Temporary login credentials</h2>
              <p>Give these details directly to {securityCredentials.fullName}. The temporary password will not be shown again after this dialog is closed.</p>
            </div>
            <button type="button" className="icon-button" onClick={() => setSecurityCredentials(null)} aria-label="Close credentials"><X size={19} /></button>
          </div>
          <label>Username
            <input readOnly value={securityCredentials.username} />
          </label>
          <label>Temporary password
            <input readOnly value={securityCredentials.temporaryPassword} />
          </label>
          <div className="modal-note"><AlertCircle size={15} /> The officer must set a new password of at least 12 characters, including uppercase, lowercase, and a number, before accessing the system.</div>
          <div className="modal-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                const credentials = `Username: ${securityCredentials.username}\nTemporary password: ${securityCredentials.temporaryPassword}`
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
                    copied = false
                  }

                  area.remove()
                  if (copied) {
                    notify('Credentials copied. Share them securely.')
                  } else {
                    notify('Copy failed. Select the username and password fields and copy them separately.')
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
          <label>Property address *<input required autoFocus placeholder="e.g. 12 Unity Crescent" value={form.address || ''} onChange={e => setForm({ ...form, address: e.target.value })} /></label>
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
          <label>Building / property *<select required value={form.property || ''} onChange={e => setForm({ ...form, property: e.target.value })}><option value="">Select a building</option>{properties.filter(item => item.zone === form.zone).map(item => <option key={item.id} value={item.code}>{item.code} — {item.address}</option>)}</select></label>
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
        {modal === 'Vehicle' && <>
          <label>Vehicle number plate *<input required autoFocus placeholder="e.g. ABC-123-XY" value={form.plate || ''} onChange={e => setForm({ ...form, plate: e.target.value })} /></label>
          <label>Owner name *<input required placeholder="Vehicle owner" value={form.owner || ''} onChange={e => setForm({ ...form, owner: e.target.value })} /></label>
          <label>Vehicle type<select value={form.type || 'Car'} onChange={e => setForm({ ...form, type: e.target.value })}>{['Car', 'SUV', 'Motorcycle', 'Van', 'Bus', 'Truck', 'Other'].map(t => <option key={t}>{t}</option>)}</select></label>
          <label>Property code<input placeholder="e.g. IRE-A-0001" value={form.property || ''} onChange={e => setForm({ ...form, property: e.target.value })} /></label>
        </>}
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
              <option value="account">Staff account (email invitation)</option>
              <option value="security_account">Security account (generated username + temporary password)</option>
            </select>
          </label>
          {form.staffType === 'account' && <label>Email address *
            <input required type="email" autoComplete="email" placeholder="staff@example.com" value={form.email || ''} onChange={e => setForm({ ...form, email: e.target.value })} />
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
            <small>The username (IREPOSEC001, IREPOSEC002, etc.) and temporary password are generated automatically. The account is estate-wide, with no census-zone assignment.</small>
          </>}
          <label>Staff role<select value={form.role || 'Census Officer'} onChange={e => setForm({ ...form, role: e.target.value })} disabled={form.staffType === 'security_account' || !['central_admin', 'zone_admin'].includes(currentRole)}>{(currentRole === 'central_admin' ? ['Zone Admin', 'Census Officer', 'Security Officer'] : ['Census Officer', 'Security Officer']).map(t => <option key={t}>{t}</option>)}</select></label>
          <label>Phone number<input placeholder="Staff contact number" value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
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
        <div className="modal-note"><AlertCircle size={15} /> {modal === 'Staff member' ? (form.staffType === 'account' ? 'A login account will be created and an invitation sent to the email address provided.' : form.staffType === 'security_account' ? 'A security login is created without an email invitation. The officer must change the temporary password at first sign-in.' : 'This saves a staff directory entry only. No email or login account is required, and it does not grant access to the system.') : 'Check the save confirmation to see whether this record was saved to Supabase or only to this browser.'}</div>
        <div className="modal-actions"><button type="button" className="button button-secondary" onClick={() => setModal('')}>Cancel</button><button type="submit" className="button button-primary"><Plus size={16} /> Save record</button></div>
      </form></div>}
    </div>
  )
}



function CensusCampaigns({ currentRole, availableZones, notify }) {
  const [campaigns, setCampaigns] = useState([])
  const [campaignZones, setCampaignZones] = useState([])
  const [assignments, setAssignments] = useState([])
  const [officers, setOfficers] = useState([])
  const [history, setHistory] = useState([])
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedOfficer, setSelectedOfficer] = useState({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false

    async function loadCampaignData() {
      if (!supabase || currentRole !== 'central_admin') {
        setLoading(false)
        setCampaigns([])
        setCampaignZones([])
        setAssignments([])
        setOfficers([])
        setHistory([])
        return
      }

      setLoading(true)
      setError('')

      const [
        campaignResult,
        zoneResult,
        assignmentResult,
        officerResult,
        historyResult
      ] = await Promise.all([
        supabase
          .from('census_campaigns')
          .select('id, name, description, status, created_at, started_at, paused_at, closed_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('census_campaign_zones')
          .select('campaign_id, zone_id'),
        supabase
          .from('census_campaign_officers')
          .select('campaign_id, officer_id, zone_id, assigned_at, revoked_at'),
        supabase
          .from('profiles')
          .select('id, full_name, zone_id')
          .eq('role', 'census_officer')
          .eq('active', true)
          .order('full_name'),
        supabase
          .from('census_campaign_history')
          .select('id, campaign_id, zone_id, officer_id, action, note, created_at')
          .order('created_at', { ascending: false })
          .limit(20)
      ])

      if (cancelled) return

      const results = [
        campaignResult,
        zoneResult,
        assignmentResult,
        officerResult,
        historyResult
      ]
      const failed = results.find(result => result.error)

      if (failed) {
        console.error('Campaign data could not be loaded:', failed.error.message)
        setError(failed.error.message)
      } else {
        setCampaigns(campaignResult.data || [])
        setCampaignZones(zoneResult.data || [])
        setAssignments(assignmentResult.data || [])
        setOfficers(officerResult.data || [])
        setHistory(historyResult.data || [])
      }

      setLoading(false)
    }

    loadCampaignData()

    return () => {
      cancelled = true
    }
  }, [currentRole, refresh])

  const zoneName = id =>
    availableZones.find(zone => zone.id === id)?.name || 'Unknown zone'

  const officerName = id =>
    officers.find(officer => officer.id === id)?.full_name || 'Census officer'

  async function runCampaignAction(action, campaignId, officerId) {
    if (!supabase || currentRole !== 'central_admin') {
      return notify('Only an authorised Central Admin can manage census campaigns.')
    }

    setBusy(true)

    let result

    if (action === 'create') {
      if (!name.trim()) {
        setBusy(false)
        return notify('Enter a name for the census campaign.')
      }

      result = await supabase.rpc('create_census_campaign', {
        p_name: name.trim(),
        p_description: description.trim() || null
      })
    } else if (action === 'status') {
      result = await supabase.rpc('set_census_campaign_status', {
        p_campaign_id: campaignId,
        p_new_status: officerId
      })
    } else if (action === 'assign') {
      if (!officerId) {
        setBusy(false)
        return notify('Choose a census officer first.')
      }

      result = await supabase.rpc('assign_census_officer', {
        p_campaign_id: campaignId,
        p_officer_id: officerId
      })
    } else if (action === 'revoke') {
      result = await supabase.rpc('revoke_census_officer_assignment', {
        p_campaign_id: campaignId,
        p_officer_id: officerId
      })
    }

    setBusy(false)

    if (result?.error) {
      console.error('Campaign action failed:', result.error.message)
      return notify(`Campaign action failed: ${result.error.message}`)
    }

    if (action === 'create') {
      setName('')
      setDescription('')
      notify('Campaign created successfully.')
    } else if (action === 'assign') {
      notify('Census officer assigned to the campaign.')
    } else if (action === 'revoke') {
      notify('Officer assignment revoked. The audit history is retained.')
    } else {
      notify('Campaign status updated.')
    }

    setRefresh(value => value + 1)
  }

  if (currentRole !== 'central_admin') {
    return (
      <section className="panel data-panel">
        <div className="empty-state">
          <ShieldCheck size={27} />
          <p>Central Admin access required</p>
          <span>Your current role cannot manage census campaigns.</span>
        </div>
      </section>
    )
  }

  if (!supabase) {
    return (
      <section className="panel data-panel">
        <div className="empty-state">
          <AlertCircle size={27} />
          <p>Supabase is not configured.</p>
        </div>
      </section>
    )
  }

  const inputStyle = {
    width: '100%',
    padding: '10px 11px',
    border: '1px solid #dce3ed',
    borderRadius: '7px',
    background: '#fff',
    color: '#253246',
    font: 'inherit',
    fontSize: '12px'
  }

  const activeAssignment = (campaignId, officerId) =>
    assignments.some(item =>
      item.campaign_id === campaignId &&
      item.officer_id === officerId &&
      !item.revoked_at
    )

  const statusStyle = status => ({
    display: 'inline-block',
    padding: '5px 8px',
    borderRadius: '6px',
    background: status === 'active' ? '#e5f7ed' :
      status === 'closed' ? '#edf0f4' :
      status === 'paused' ? '#fff2df' : '#eaf2ff',
    color: status === 'active' ? '#187346' :
      status === 'closed' ? '#596579' :
      status === 'paused' ? '#996018' : '#1c58b6',
    fontSize: '10px',
    fontWeight: 700,
    textTransform: 'capitalize'
  })

  return (
    <div style={{ display: 'grid', gap: '18px' }}>
      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Create a census campaign</h2>
            <p>Campaigns organise temporary census access across Zones A–D.</p>
          </div>
          <span className="count-pill">Central Admin</span>
        </div>

        <form
          onSubmit={event => {
            event.preventDefault()
            runCampaignAction('create')
          }}
          style={{ padding: '18px', display: 'grid', gap: '12px' }}
        >
          <label style={{ display: 'grid', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
            Campaign name *
            <input
              style={inputStyle}
              required
              maxLength={120}
              placeholder="e.g. 2026 Estate Census"
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </label>
          <label style={{ display: 'grid', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
            Description
            <textarea
              style={{ ...inputStyle, minHeight: '72px', resize: 'vertical' }}
              maxLength={1000}
              placeholder="Optional purpose, scope, or instructions"
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </label>
          <div style={{ fontSize: '11px', color: '#687588', lineHeight: 1.6 }}>
            Campaign creation uses the database function, which registers the campaign and its four zone records. Creation does not start the campaign automatically.
          </div>
          <div>
            <button className="button button-primary" type="submit" disabled={busy}>
              <Plus size={16} /> Create campaign
            </button>
          </div>
        </form>
      </section>

      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Campaign register</h2>
            <p>Start, pause, resume, or close census campaigns.</p>
          </div>
          <button
            type="button"
            className="button button-secondary"
            disabled={loading || busy}
            onClick={() => setRefresh(value => value + 1)}
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="empty-state"><p>Loading campaign data…</p></div>
        ) : error ? (
          <div className="empty-state">
            <AlertCircle size={25} />
            <p>Campaign data could not be loaded.</p>
            <small>{error}</small>
            <button className="button button-secondary" onClick={() => setRefresh(value => value + 1)}>
              Retry
            </button>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="empty-state">
            <ClipboardCheck size={27} />
            <p>No census campaigns yet</p>
            <span>Create a campaign above to get started.</span>
          </div>
        ) : (
          <div style={{ padding: '16px', display: 'grid', gap: '14px' }}>
            {campaigns.map(campaign => {
              const coveredZones = campaignZones
                .filter(item => item.campaign_id === campaign.id)
                .map(item => zoneName(item.zone_id))

              const campaignAssignments = assignments.filter(
                item => item.campaign_id === campaign.id
              )

              const currentStatus = String(campaign.status).toLowerCase()

              return (
                <article
                  key={campaign.id}
                  style={{
                    border: '1px solid #e5eaf1',
                    borderRadius: '10px',
                    padding: '15px',
                    display: 'grid',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div>
                      <h3 style={{ margin: '0 0 5px', fontSize: '14px', color: '#253246' }}>
                        {campaign.name}
                      </h3>
                      <p style={{ margin: 0, color: '#687588', fontSize: '11px', lineHeight: 1.6 }}>
                        {campaign.description || 'No description provided.'}
                      </p>
                    </div>
                    <span style={statusStyle(currentStatus)}>{currentStatus}</span>
                  </div>

                  <div style={{ fontSize: '11px', color: '#687588', lineHeight: 1.8 }}>
                    <strong>Zones:</strong> {coveredZones.length ? coveredZones.join(', ') : 'No zone records visible'}
                    <br />
                    <strong>Created:</strong> {new Date(campaign.created_at).toLocaleString()}
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {currentStatus === 'created' && (
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'active')}
                      >
                        Start campaign
                      </button>
                    )}
                    {currentStatus === 'active' && (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'paused')}
                      >
                        Pause campaign
                      </button>
                    )}
                    {currentStatus === 'paused' && (
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'active')}
                      >
                        Resume campaign
                      </button>
                    )}
                    {currentStatus !== 'closed' && (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Close this campaign? Census access through this campaign will no longer be active.')) {
                            runCampaignAction('status', campaign.id, 'closed')
                          }
                        }}
                      >
                        Close campaign
                      </button>
                    )}
                  </div>

                  <div style={{ borderTop: '1px solid #edf0f4', paddingTop: '12px', display: 'grid', gap: '10px' }}>
                    <strong style={{ fontSize: '12px' }}>Census officer assignments</strong>

                    <form
                      onSubmit={event => {
                        event.preventDefault()
                        runCampaignAction('assign', campaign.id, selectedOfficer[campaign.id])
                      }}
                      style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
                    >
                      <select
                        aria-label={`Officer for ${campaign.name}`}
                        style={{ ...inputStyle, flex: '1 1 210px', minWidth: 0 }}
                        value={selectedOfficer[campaign.id] || ''}
                        onChange={event => setSelectedOfficer(old => ({
                          ...old,
                          [campaign.id]: event.target.value
                        }))}
                      >
                        <option value="">Choose an active census officer</option>
                        {officers.map(officer => (
                          <option
                            key={officer.id}
                            value={officer.id}
                            disabled={activeAssignment(campaign.id, officer.id)}
                          >
                            {officer.full_name || 'Unnamed officer'} — {zoneName(officer.zone_id)}
                            {activeAssignment(campaign.id, officer.id) ? ' (assigned)' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="button button-primary"
                        disabled={busy || currentStatus === 'closed' || !selectedOfficer[campaign.id]}
                      >
                        Assign officer
                      </button>
                    </form>

                    {campaignAssignments.length === 0 ? (
                      <p style={{ margin: 0, color: '#8994a4', fontSize: '11px' }}>
                        No officer assignments recorded.
                      </p>
                    ) : (
                      <div style={{ display: 'grid', gap: '8px' }}>
                        {campaignAssignments.map(assignment => (
                          <div
                            key={`${assignment.campaign_id}-${assignment.officer_id}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '10px',
                              flexWrap: 'wrap',
                              background: '#f7f9fc',
                              borderRadius: '7px',
                              padding: '10px'
                            }}
                          >
                            <div style={{ fontSize: '11px', lineHeight: 1.7 }}>
                              <strong>{officerName(assignment.officer_id)}</strong>
                              <br />
                              <span style={{ color: '#687588' }}>
                                {zoneName(assignment.zone_id)} · {assignment.revoked_at ? 'Revoked' : 'Assigned'}
                              </span>
                            </div>
                            {!assignment.revoked_at && (
                              <button
                                type="button"
                                className="button button-secondary"
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm('Revoke this officer assignment? The assignment history will be retained.')) {
                                    runCampaignAction('revoke', campaign.id, assignment.officer_id)
                                  }
                                }}
                              >
                                Revoke assignment
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Recent campaign history</h2>
            <p>Latest recorded campaign and assignment actions.</p>
          </div>
        </div>
        {history.length === 0 ? (
          <div className="empty-state"><p>No campaign history entries visible.</p></div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>TIME</th>
                  <th>ACTION</th>
                  <th>ZONE</th>
                  <th>OFFICER</th>
                  <th>NOTE</th>
                </tr>
              </thead>
              <tbody>
                {history.map(entry => (
                  <tr key={entry.id}>
                    <td>{new Date(entry.created_at).toLocaleString()}</td>
                    <td>{entry.action}</td>
                    <td>{entry.zone_id ? zoneName(entry.zone_id) : 'All zones'}</td>
                    <td>{entry.officer_id ? officerName(entry.officer_id) : '—'}</td>
                    <td>{entry.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="role-notice">
          <ShieldCheck size={17} />
          <span>
            Campaign and assignment changes use authorised database functions. Revoked assignments and closed campaigns are retained for audit purposes; this screen does not delete officer accounts or census records.
          </span>
        </div>
      </section>
    </div>
  )
}

function Status({ value }) {
  const className = value === 'Approved' || value === 'Active' || value === 'Registered' ? 'approved' : value === 'Pending' ? 'pending' : 'draft'
  return <span className={`status-badge ${className}`}><span />{value}</span>
}

function Empty() {
  return <div className="empty-state"><Search size={27} /><p>No matching records found</p><span>Try changing your search or filter.</span></div>
}

function PropertyTable({ items, onDelete, compact = false }) {
  if (!items.length) return <Empty />
  return <div className="table-scroll"><table><thead><tr><th>PROPERTY</th><th>ZONE</th><th>TYPE</th><th>OWNER / LANDLORD</th><th>OCCUPANTS</th><th>STATUS</th>{!compact && <th>ACTION</th>}</tr></thead><tbody>{items.map(p => <tr key={p.id}><td><div className="property-cell"><div className="property-icon">{p.type === 'Shop' ? <Store size={17} /> : p.type === 'Church' ? <Church size={17} /> : p.type === 'Factory' ? <Factory size={17} /> : <House size={17} />}</div><div><strong>{p.address}</strong><span>{p.code}</span></div></div></td><td>{p.zone}</td><td>{p.type}</td><td>{p.owner}</td><td>{p.residents}</td><td><Status value={p.status} /></td>{!compact && <td><button className="icon-button small-icon" aria-label="Delete property" onClick={() => onDelete(p.id)}><Trash2 size={16} /></button></td>}</tr>)}</tbody></table></div>
}

export default App
