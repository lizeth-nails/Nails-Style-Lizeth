import React, { useState, useEffect, useMemo } from 'react';
import { Client, ServiceItem, Appointment, Gender } from '../types/salon';
import { SERVICES } from '../lib/constants';
import { supabase } from '../lib/supabase';

interface NuevaCitaScreenProps {
  clients: Client[];
  appointments?: Appointment[];
  initialDate?: string;
  onSaveAppointment: (appt: Partial<Appointment>, newClientData?: Partial<Client>) => Promise<Appointment>;
  onCancel: () => void;
}

const getTodayIso = (): string => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const normalizeText = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

const formatCurrencyCop = (amount: number): string =>
  `$${amount.toLocaleString('es-CO')} COP`;

const formatTotalDuration = (totalMinutes: number): string => {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
};

const MORNING_SLOTS = [
  '08:00 AM', '08:30 AM', '09:00 AM', '09:30 AM',
  '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM'
];

const AFTERNOON_SLOTS = [
  '12:00 PM', '12:30 PM', '01:00 PM', '01:30 PM',
  '02:00 PM', '02:30 PM', '03:00 PM', '03:30 PM',
  '04:00 PM', '04:30 PM'
];

const EVENING_SLOTS = [
  '05:00 PM', '05:30 PM', '06:00 PM', '06:30 PM',
  '07:00 PM', '07:30 PM', '08:00 PM', '08:30 PM'
];

const ALL_DAY_SLOTS = [...MORNING_SLOTS, ...AFTERNOON_SLOTS, ...EVENING_SLOTS];

export const NuevaCitaScreen: React.FC<NuevaCitaScreenProps> = ({
  clients: initialClients = [],
  initialDate,
  onSaveAppointment,
  onCancel
}) => {
  const [clientsList, setClientsList] = useState<Client[]>(initialClients);
  const [selectedClientId, setSelectedClientId] = useState<string>('custom');

  // Estados del buscador rápido de clientes
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);

  // Quick Client form fields
  const [clientName, setClientName] = useState('');
  const [clientGender, setClientGender] = useState<Gender>('female');
  const [clientPhone, setClientPhone] = useState('');
  const [clientNotes, setClientNotes] = useState('');

  useEffect(() => {
    if (initialClients.length > 0) {
      setClientsList((prev) => {
        const map = new Map<string, Client>();
        [...initialClients, ...prev].forEach((c) => {
          if (c?.id) map.set(c.id, c);
        });
        return Array.from(map.values());
      });
    }
  }, [initialClients]);

  // Cargar clientes directamente desde Supabase al abrir la pantalla
  useEffect(() => {
    const fetchSupabaseClients = async () => {
      if (!supabase) return;
      try {
        const { data, error } = await supabase
          .from('clients')
          .select('*')
          .order('created_at', { ascending: false });

        if (!error && data) {
          setClientsList(data);
        }
      } catch (err) {
        console.error('Error al sincronizar clientes en nueva cita:', err);
      }
    };
    fetchSupabaseClients();
  }, []);

  // Filtrado en tiempo real por palabras, nombres, notas o teléfono
  const filteredClients = useMemo(() => {
    const q = normalizeText(searchQuery);
    const digitsOnly = searchQuery.replace(/\D/g, '');

    if (!q) {
      return clientsList.slice(0, 12);
    }

    return clientsList.filter((c) => {
      const nameMatch = normalizeText(c.name || '').includes(q);
      const notesMatch = normalizeText(c.notes || '').includes(q);
      const rawPhone = c.phone || '';
      const phoneTextMatch = normalizeText(rawPhone).includes(q);
      const phoneDigitsMatch =
        digitsOnly.length >= 2 && rawPhone.replace(/\D/g, '').includes(digitsOnly);

      return nameMatch || notesMatch || phoneTextMatch || phoneDigitsMatch;
    });
  }, [clientsList, searchQuery]);

  const handleSelectClient = (client: Client) => {
    setSelectedClientId(client.id);
    setSearchQuery(client.name);
    setClientName(client.name);
    setClientGender(client.gender || 'female');
    setClientPhone((client.phone || '').replace(/^\+?57\s*/, '').trim());
    setClientNotes(client.notes || '');
    setIsSearchOpen(false);
  };

  const handleClearClientSelection = () => {
    setSelectedClientId('custom');
    setSearchQuery('');
    setClientName('');
    setClientGender('female');
    setClientPhone('');
    setClientNotes('');
    setIsSearchOpen(true);
  };

  // Selección MÚLTIPLE de servicios
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([
    SERVICES[0]?.id || 'mani-pedi'
  ]);

  const toggleService = (serviceId: string) => {
    setSelectedServiceIds((prev) => {
      if (prev.includes(serviceId)) {
        // Evitar dejar 0 servicios si es el único seleccionado
        if (prev.length === 1) return prev;
        return prev.filter((id) => id !== serviceId);
      }
      return [...prev, serviceId];
    });
  };

  const selectedServices: ServiceItem[] = useMemo(() => {
    const matched = SERVICES.filter((s) => selectedServiceIds.includes(s.id));
    return matched.length > 0 ? matched : [SERVICES[0]];
  }, [selectedServiceIds]);

  const combinedServiceSummary = useMemo(() => {
    const combinedName = selectedServices.map((s) => s.name).join(' + ');
    const combinedIds = selectedServices.map((s) => s.id).join('+');
    const totalPrice = selectedServices.reduce((acc, s) => acc + (s.price_cop || 0), 0);
    const totalMinutes = selectedServices.reduce((acc, s) => acc + (s.duration_minutes || 45), 0);

    return {
      ids: combinedIds,
      name: combinedName,
      totalPrice,
      formattedPrice: formatCurrencyCop(totalPrice),
      totalMinutes,
      durationText: formatTotalDuration(totalMinutes)
    };
  }, [selectedServices]);

  // Date and Time selection
  const [selectedDate, setSelectedDate] = useState(() => initialDate || getTodayIso());

  useEffect(() => {
    if (initialDate) {
      setSelectedDate(initialDate);
    }
  }, [initialDate]);

  const [selectedTime, setSelectedTime] = useState('10:00 AM');
  const [isSaving, setIsSaving] = useState(false);

  const handleSaveOnly = async () => {
    if (!clientName.trim()) {
      alert('Por favor introduce el nombre del cliente');
      return;
    }
    if (selectedServices.length === 0) {
      alert('Por favor selecciona al menos un servicio');
      return;
    }

    setIsSaving(true);
    try {
      const cleanPhone = clientPhone.trim();
      const fullPhone = !cleanPhone
        ? ''
        : cleanPhone.startsWith('+')
        ? cleanPhone
        : `+57 ${cleanPhone}`;

      await onSaveAppointment(
        {
          client_name: clientName.trim(),
          client_gender: clientGender,
          client_phone: fullPhone,
          service_id: combinedServiceSummary.ids,
          service_name: combinedServiceSummary.name,
          service_price: combinedServiceSummary.totalPrice,
          date: selectedDate,
          time: selectedTime,
          duration_text: combinedServiceSummary.durationText,
          notes: clientNotes,
          status: 'confirmed'
        },
        selectedClientId === 'custom'
          ? {
              name: clientName.trim(),
              gender: clientGender,
              phone: fullPhone,
              notes: clientNotes,
              has_allergies: clientNotes.toLowerCase().includes('alergia')
            }
          : undefined
      );

      onCancel();
    } catch (e) {
      console.error(e);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex flex-col w-full max-w-[430px] mx-auto px-4 pb-28 pt-2">
      {/* Header */}
      <div className="flex items-center justify-between py-2 mb-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="w-10 h-10 rounded-full bg-white/80 backdrop-blur-md flex items-center justify-center text-[#23191d] shadow-xs active:scale-95 transition-transform border border-white"
            title="Regresar a Agenda"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5">
              <span className="text-[17px] font-bold text-[#23191d]">Nueva Cita</span>
              <span className="px-2 py-0.5 rounded-full bg-[#ffd9e1] text-[#891345] text-[10px] font-bold">
                SCR-02
              </span>
            </div>
            <span className="text-[12px] text-[#897176]">Agendamiento y Registro Rápido</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {/* 1. SECCIÓN CLIENTE */}
        <section className="bg-white/85 backdrop-blur-xl rounded-3xl p-4 border border-white/90 shadow-[0_4px_20px_rgba(224,90,135,0.06)] flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[#a62c5a]">
              <span className="material-symbols-outlined text-[20px]">person_pin</span>
              <h2 className="text-[15px] font-bold text-[#23191d]">Información de Cliente</h2>
            </div>
            <span className="text-[11px] text-[#7e5713] font-bold uppercase tracking-wider">
              Paso 1 de 3
            </span>
          </div>

          {/* Buscador Predictivo de Clientes */}
          <div className="flex flex-col gap-1.5 relative">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-semibold text-[#564146]">
                Buscar Cliente Registrado
              </label>
              {(searchQuery || selectedClientId !== 'custom') && (
                <button
                  type="button"
                  onClick={handleClearClientSelection}
                  className="text-[11px] font-bold text-[#a62c5a] hover:underline"
                >
                  Limpiar / Nuevo
                </button>
              )}
            </div>

            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setIsSearchOpen(true);
                  if (selectedClientId !== 'custom') {
                    setSelectedClientId('custom');
                  }
                }}
                placeholder="Escribe nombre, palabra o celular (ej: Claudia, bloque 5)..."
                className="w-full h-12 pl-10 pr-10 bg-[#fff0f3]/70 border border-[#ffd9e1] rounded-2xl text-[13px] text-[#23191d] focus:outline-none focus:bg-white transition-colors font-medium"
              />
              <span className="material-symbols-outlined absolute left-3 top-3 text-[20px] text-[#a62c5a] pointer-events-none">
                search
              </span>

              {searchQuery && (
                <button
                  type="button"
                  onClick={handleClearClientSelection}
                  aria-label="Borrar búsqueda"
                  className="absolute right-2.5 top-2.5 w-7 h-7 rounded-full flex items-center justify-center text-[#897176] hover:bg-[#ffd9e1]/60"
                >
                  <span className="material-symbols-outlined text-[18px]">close</span>
                </button>
              )}
            </div>

            {/* Lista desplegable filtrada en tiempo real */}
            {isSearchOpen && (
              <div className="mt-1 bg-white border border-[#ffd9e1] rounded-2xl shadow-lg max-h-56 overflow-y-auto divide-y divide-[#fff0f3] z-20">
                <div className="px-3 py-2 bg-[#fff0f3]/60 flex items-center justify-between text-[11px] text-[#897176]">
                  <span>
                    {searchQuery.trim()
                      ? `${filteredClients.length} coincidencia(s)`
                      : 'Clientes recientes (escribe para filtrar todos)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsSearchOpen(false)}
                    className="font-bold text-[#a62c5a]"
                  >
                    Cerrar
                  </button>
                </div>

                {filteredClients.length > 0 ? (
                  filteredClients.map((c) => {
                    const isSelected = selectedClientId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => handleSelectClient(c)}
                        className={`w-full text-left px-3.5 py-2.5 flex flex-col gap-0.5 transition-colors ${
                          isSelected ? 'bg-[#ffe3ea]' : 'hover:bg-[#fff0f3]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-bold text-[#23191d]">
                            {c.name}
                          </span>
                          <span className="text-[11px] font-semibold text-[#a62c5a] shrink-0">
                            {c.phone}
                          </span>
                        </div>
                        {c.notes && (
                          <span className="text-[11px] text-[#897176] line-clamp-1">
                            {c.notes}
                          </span>
                        )}
                      </button>
                    );
                  })
                ) : (
                  <div className="p-3.5 text-center flex flex-col gap-2">
                    <span className="text-[12px] text-[#897176]">
                      No se encontró ningún cliente con "{searchQuery}".
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setClientName(searchQuery.trim());
                        setSelectedClientId('custom');
                        setIsSearchOpen(false);
                      }}
                      className="text-[12px] font-bold text-[#a62c5a] bg-[#fff0f3] py-1.5 px-3 rounded-xl self-center"
                    >
                      Usar "{searchQuery.trim()}" como cliente nuevo
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Formulario de Cliente Rápido */}
          <div className="p-3 bg-[#fff0f3]/50 rounded-2xl border border-[#ffd9e1]/70 flex flex-col gap-3 mt-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#7e5713] font-bold uppercase tracking-wider">
                {selectedClientId === 'custom'
                  ? 'Datos del Cliente (Nuevo o Manual)'
                  : 'Cliente Registrado Seleccionado'}
              </span>
              <span className="text-[11px] text-[#006b2e] font-semibold flex items-center gap-0.5">
                <span className="material-symbols-outlined text-[14px]">bolt</span>
                Sincronizado Supabase
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-[#564146]">Nombre y Apellido</label>
              <input
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Ej: Marcela Torres"
                className="w-full h-11 px-3 bg-white rounded-xl text-[13px] text-[#23191d] focus:outline-none border border-[#ffd9e1] shadow-xs font-medium"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-[#564146]">Género / Tratamiento</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setClientGender('female')}
                  className={`h-10 rounded-xl text-[12px] font-bold flex items-center justify-center gap-1 ${
                    clientGender === 'female'
                      ? 'bg-[#a62c5a] text-white'
                      : 'bg-white text-[#564146] border border-[#ffd9e1]'
                  }`}
                >
                  Femenino (Ella ♀)
                </button>
                <button
                  type="button"
                  onClick={() => setClientGender('male')}
                  className={`h-10 rounded-xl text-[12px] font-bold flex items-center justify-center gap-1 ${
                    clientGender === 'male'
                      ? 'bg-[#7e5713] text-white'
                      : 'bg-white text-[#564146] border border-[#ffd9e1]'
                  }`}
                >
                  Masculino (Él ♂)
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-semibold text-[#564146]">WhatsApp Móvil</label>
              <input
                type="tel"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="315 789 4432"
                className="w-full h-11 px-3 bg-white border border-[#ffd9e1] rounded-xl text-[13px] text-[#23191d] focus:outline-none shadow-xs font-medium"
              />
            </div>
          </div>
        </section>

        {/* 2. SECCIÓN SERVICIOS (SELECCIÓN MÚLTIPLE) */}
        <section className="bg-white/85 backdrop-blur-xl rounded-3xl p-4 border border-white/90 shadow-[0_4px_20px_rgba(224,90,135,0.06)] flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[#a62c5a]">
              <span className="material-symbols-outlined text-[20px]">spa</span>
              <h2 className="text-[15px] font-bold text-[#23191d]">Servicios a Realizar</h2>
            </div>
            <span className="text-[11px] text-[#7e5713] font-bold uppercase tracking-wider">
              Paso 2 de 3
            </span>
          </div>

          <p className="text-[11px] text-[#897176] -mt-1">
            Toca uno o varios servicios para combinarlos en la misma cita:
          </p>

          <div className="flex flex-col gap-2">
            {SERVICES.map((srv) => {
              const isSelected = selectedServiceIds.includes(srv.id);
              return (
                <div
                  key={srv.id}
                  onClick={() => toggleService(srv.id)}
                  className={`p-3 rounded-2xl cursor-pointer transition-all border select-none ${
                    isSelected
                      ? 'bg-[#c64673] text-white border-[#a62c5a] shadow-md'
                      : 'bg-[#fff0f3]/70 hover:bg-[#fff0f3] text-[#23191d] border-[#ffd9e1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="material-symbols-outlined text-[20px]">
                        {isSelected ? 'check_box' : 'check_box_outline_blank'}
                      </span>
                      <div className="flex flex-col">
                        <span className="text-[14px] font-bold leading-tight">{srv.name}</span>
                        <span
                          className={`text-[11px] ${
                            isSelected ? 'text-white/85' : 'text-[#897176]'
                          }`}
                        >
                          Duración aprox: {srv.duration_text}
                        </span>
                      </div>
                    </div>
                    <span className="text-[13px] font-bold shrink-0">{srv.price_formatted}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Resumen de servicios combinados */}
          <div className="mt-1 p-3 rounded-2xl bg-[#fff0f3] border border-[#ffd9e1] flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#891345]">
                Resumen ({selectedServices.length}{' '}
                {selectedServices.length === 1 ? 'servicio' : 'servicios'})
              </span>
              <span className="text-[11px] font-semibold text-[#564146]">
                Tiempo total: {combinedServiceSummary.durationText}
              </span>
            </div>
            <p className="text-[12px] font-semibold text-[#23191d] leading-snug">
              {combinedServiceSummary.name}
            </p>
            <div className="flex items-center justify-between pt-1 border-t border-[#ffd9e1]/80">
              <span className="text-[12px] font-bold text-[#564146]">Total a cobrar:</span>
              <span className="text-[15px] font-extrabold text-[#a62c5a]">
                {combinedServiceSummary.formattedPrice}
              </span>
            </div>
          </div>
        </section>

        {/* 3. SECCIÓN FECHA Y HORA */}
        <section className="bg-white/85 backdrop-blur-xl rounded-3xl p-4 border border-white/90 shadow-[0_4px_20px_rgba(224,90,135,0.06)] flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[#a62c5a]">
              <span className="material-symbols-outlined text-[20px]">calendar_clock</span>
              <h2 className="text-[15px] font-bold text-[#23191d]">Fecha y Hora</h2>
            </div>
            <span className="text-[11px] text-[#7e5713] font-bold uppercase tracking-wider">
              Paso 3 de 3
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <label className="text-[12px] font-semibold text-[#564146]">Fecha de la Cita</label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full p-2.5 bg-white border border-[#ffd9e1] rounded-xl text-[13px] font-medium"
            />

            <label className="text-[12px] font-semibold text-[#564146] mt-2">Hora de la Sesión</label>
            <select
              value={selectedTime}
              onChange={(e) => setSelectedTime(e.target.value)}
              className="w-full p-2.5 bg-white border border-[#ffd9e1] rounded-xl text-[13px] font-medium"
            >
              {ALL_DAY_SLOTS.map((slot) => (
                <option key={slot} value={slot}>{slot}</option>
              ))}
            </select>
          </div>
        </section>

        {/* Botón de Guardar */}
        <button
          type="button"
          disabled={isSaving}
          onClick={handleSaveOnly}
          className="w-full py-3.5 bg-gradient-to-r from-[#a62c5a] to-[#c64673] text-white font-bold rounded-2xl shadow-md hover:opacity-95 transition-all text-sm uppercase tracking-wider"
        >
          {isSaving
            ? 'Guardando Cita...'
            : `Confirmar Cita • ${combinedServiceSummary.formattedPrice}`}
        </button>
      </div>
    </div>
  );
};
