import { supabase } from './supabase';

// The admins policy only returns the signed-in user's own row.
export async function isAdminSession(session) {
  if (!session) return { allowed: false, error: null };

  const { data, error } = await supabase
    .from('admins')
    .select('email')
    .limit(1);

  if (error) return { allowed: false, error };
  return { allowed: Array.isArray(data) && data.length > 0, error: null };
}
