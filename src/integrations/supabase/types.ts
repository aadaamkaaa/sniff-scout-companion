export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      core_agents: {
        Row: {
          app_version: string | null
          breed: string
          created_at: string
          hostname: string | null
          id: string
          install_id: string
          kind: string
          last_seen_at: string | null
          last_summary: Json | null
          mode: string | null
          name: string
          platform: string | null
          revoked: boolean
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          app_version?: string | null
          breed?: string
          created_at?: string
          hostname?: string | null
          id?: string
          install_id: string
          kind?: string
          last_seen_at?: string | null
          last_summary?: Json | null
          mode?: string | null
          name?: string
          platform?: string | null
          revoked?: boolean
          token_hash: string
        }
        Update: {
          app_version?: string | null
          breed?: string
          created_at?: string
          hostname?: string | null
          id?: string
          install_id?: string
          kind?: string
          last_seen_at?: string | null
          last_summary?: Json | null
          mode?: string | null
          name?: string
          platform?: string | null
          revoked?: boolean
          token_hash?: string
        }
        Relationships: []
      }
      core_ai_calls: {
        Row: {
          agent_id: string | null
          created_at: string
          error_code: string | null
          id: string
          input_tokens: number | null
          latency_ms: number | null
          model: string
          ok: boolean
          output_tokens: number | null
          provider: string
          role: string
          task_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          error_code?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model: string
          ok: boolean
          output_tokens?: number | null
          provider: string
          role: string
          task_id?: string | null
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          error_code?: string | null
          id?: string
          input_tokens?: number | null
          latency_ms?: number | null
          model?: string
          ok?: boolean
          output_tokens?: number | null
          provider?: string
          role?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "core_ai_calls_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "core_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "core_ai_calls_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "core_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      core_events: {
        Row: {
          agent_id: string
          client_event_id: string
          created_at: string
          data: Json | null
          id: string
          t: string
          type: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          client_event_id: string
          created_at?: string
          data?: Json | null
          id?: string
          t: string
          type: string
        }
        Update: {
          agent_id?: string
          client_event_id?: string
          created_at?: string
          data?: Json | null
          id?: string
          t?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "core_events_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "core_agents"
            referencedColumns: ["id"]
          },
        ]
      }
      core_knowledge: {
        Row: {
          agent_id: string | null
          confidence: number
          created_at: string
          evidence: Json | null
          id: string
          review_after: string | null
          scope: string | null
          source_task_id: string | null
          statement: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          confidence?: number
          created_at?: string
          evidence?: Json | null
          id?: string
          review_after?: string | null
          scope?: string | null
          source_task_id?: string | null
          statement: string
          status?: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          confidence?: number
          created_at?: string
          evidence?: Json | null
          id?: string
          review_after?: string | null
          scope?: string | null
          source_task_id?: string | null
          statement?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "core_knowledge_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "core_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "core_knowledge_source_task_id_fkey"
            columns: ["source_task_id"]
            isOneToOne: false
            referencedRelation: "core_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      core_messages: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          from_role: string
          id: string
          kind: string
          task_id: string
          to_role: string
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          created_at?: string
          from_role: string
          id?: string
          kind: string
          task_id: string
          to_role: string
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          from_role?: string
          id?: string
          kind?: string
          task_id?: string
          to_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "core_messages_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "core_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      core_tasks: {
        Row: {
          agent_id: string
          assigned_role: string | null
          attempts: number
          client_id: string | null
          context: Json | null
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          input: string | null
          kind: string
          lease_until: string | null
          parent_id: string | null
          priority: number
          reply: string | null
          result: Json | null
          risk: string
          severity: number
          source: string
          started_at: string | null
          status: string
          title: string
          urgency: number
          verification: Json | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          assigned_role?: string | null
          attempts?: number
          client_id?: string | null
          context?: Json | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: string | null
          kind: string
          lease_until?: string | null
          parent_id?: string | null
          priority?: number
          reply?: string | null
          result?: Json | null
          risk?: string
          severity?: number
          source: string
          started_at?: string | null
          status?: string
          title: string
          urgency?: number
          verification?: Json | null
        }
        Update: {
          agent_id?: string
          assigned_role?: string | null
          attempts?: number
          client_id?: string | null
          context?: Json | null
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          input?: string | null
          kind?: string
          lease_until?: string | null
          parent_id?: string | null
          priority?: number
          reply?: string | null
          result?: Json | null
          risk?: string
          severity?: number
          source?: string
          started_at?: string | null
          status?: string
          title?: string
          urgency?: number
          verification?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "core_tasks_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "core_agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "core_tasks_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "core_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      core_claim_task: {
        Args: { p_agent: string; p_lease_seconds?: number; p_task?: string }
        Returns: {
          agent_id: string
          assigned_role: string | null
          attempts: number
          client_id: string | null
          context: Json | null
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          input: string | null
          kind: string
          lease_until: string | null
          parent_id: string | null
          priority: number
          reply: string | null
          result: Json | null
          risk: string
          severity: number
          source: string
          started_at: string | null
          status: string
          title: string
          urgency: number
          verification: Json | null
        }[]
        SetofOptions: {
          from: "*"
          to: "core_tasks"
          isOneToOne: false
          isSetofReturn: true
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
