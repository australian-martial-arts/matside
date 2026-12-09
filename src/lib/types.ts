export type Role = 'super_admin' | 'system_admin' | 'location_manager' | 'supervisor' | 'employee' | 'advisor';

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Admin',
  system_admin: 'System Administrator',
  location_manager: 'Location Manager',
  supervisor: 'Supervisor',
  employee: 'Employee',
  advisor: 'Advisor',
};

export const EMPLOYMENT_LABEL: Record<string, string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  casual: 'Casual',
  contractor: 'Contractor',
  volunteer: 'Volunteer',
};

export interface Business {
  id: string; name: string; abn: string | null; timezone: string;
  week_start: number; pay_period: 'weekly' | 'fortnightly' | 'monthly';
}
export interface Location {
  id: string; business_id: string; name: string; address: string | null; timezone: string | null;
  lat: number | null; lng: number | null; geofence_m: number | null; archived: boolean;
}
export interface Area {
  id: string; business_id: string; location_id: string; name: string; colour: string;
  cost_centre: string | null; sort_order: number; archived: boolean;
}
export interface Member {
  id: string; business_id: string; user_id: string | null; display_name: string; role: Exclude<Role, 'super_admin'>;
  employment_type: string; job_title: string | null; can_see_pay: boolean; status: 'invited' | 'active' | 'archived';
}
export interface MemberPrivate {
  member_id: string; email: string | null; phone: string | null; dob: string | null;
  emergency_name: string | null; emergency_phone: string | null;
}
export interface Shift {
  id: string; business_id: string; location_id: string; area_id: string; member_id: string | null;
  start_at: string; end_at: string; until_required: boolean; break_minutes: number; notes: string | null;
  published_at: string | null; has_unpublished_changes: boolean; confirmed_at: string | null;
}
export interface Timesheet {
  id: string; business_id: string; member_id: string; shift_id: string | null; location_id: string; area_id: string | null;
  clock_in: string; clock_out: string | null; break_minutes: number;
  in_lat: number | null; in_lng: number | null; out_lat: number | null; out_lng: number | null;
  source: 'app' | 'manual' | 'kiosk'; status: 'open' | 'pending' | 'approved' | 'rejected';
  notes: string | null; edit_reason: string | null; approved_at: string | null;
}
export interface Notification {
  id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string;
}
