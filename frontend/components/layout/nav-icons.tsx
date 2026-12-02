import {
  BarChart3,
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  HelpCircle,
  LayoutGrid,
  LogOut,
  MessageCircle,
  Settings,
  Stethoscope,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { NavItem } from "@/lib/nav";

export const NAV_ICONS: Record<NavItem["icon"], LucideIcon> = {
  calendar: CalendarPlus,
  clipboard: ClipboardList,
  layout: LayoutGrid,
  userPlus: UserPlus,
  calendarDays: CalendarDays,
  stethoscope: Stethoscope,
  chart: BarChart3,
  barChart: BarChart3,
  messages: MessageCircle,
  users: Users,
  settings: Settings,
  help: HelpCircle,
  logout: LogOut,
};
