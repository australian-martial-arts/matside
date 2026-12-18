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
  settings: Record<string, unknown>;
}
export interface Location {
  id: string; business_id: string; name: string; address: string | null; timezone: string | null;
  lat: number | null; lng: number | null; geofence_m: number | null; archived: boolean;
  phone_clock_in?: boolean; phone_clock_out?: boolean; photo_clock_in?: boolean; photo_clock_out?: boolean; photo_logo?: boolean;
}
export interface Area {
  id: string; business_id: string; location_id: string; name: string; colour: string;
  cost_centre: string | null; sort_order: number; archived: boolean;
  sales_per_staff?: number | null; min_staff?: number;
}
export interface Member {
  id: string; business_id: string; user_id: string | null; display_name: string; role: Exclude<Role, 'super_admin'>;
  employment_type: string; job_title: string | null; can_see_pay: boolean; status: 'invited' | 'active' | 'archived';
  classification?: string | null;
  perms?: Partial<Record<string, boolean>>;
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
  break_answer?: 'took_unrecorded' | 'no_break' | 'not_needed' | null; auto_approved?: boolean;
}
export interface Notification {
  id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string;
}

export interface Availability {
  id: string; business_id: string; member_id: string; kind: 'unavailable' | 'preferred';
  weekday: number | null; on_date: string | null; start_time: string | null; end_time: string | null; note: string | null;
  location_id?: string | null; // null = every location
}
export interface LeaveType {
  id: string; business_id: string; name: string; paid: boolean; accrues_per_hour: number; applies_to: string[];
  requires_document: boolean; allow_negative: boolean; archived: boolean; sort_order: number;
}
export interface LeaveRequest {
  id: string; business_id: string; member_id: string; leave_type_id: string; start_date: string; end_date: string;
  hours: number; reason: string | null; document_path: string | null; status: 'pending' | 'approved' | 'declined' | 'cancelled';
  decision_note: string | null; created_at: string;
}
export interface ShiftRequest {
  id: string; business_id: string; shift_id: string; kind: 'claim' | 'offer' | 'giveaway' | 'swap';
  from_member: string | null; to_member: string | null; swap_shift_id: string | null;
  status: 'awaiting_colleague' | 'awaiting_manager' | 'approved' | 'declined' | 'cancelled' | 'expired'; note: string | null; created_at: string;
}
export interface Post {
  id: string; business_id: string; author_id: string | null; body: string; location_id: string | null; area_id: string | null;
  audience_role: 'managers' | 'staff' | null; requires_ack: boolean; pinned: boolean; created_at: string;
}
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
