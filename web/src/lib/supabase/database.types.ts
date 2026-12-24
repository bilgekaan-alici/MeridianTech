// Written by `npm run db:types` from supabase/migrations. Do not edit: the test test/db/types.test.ts compares it with the migrations.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
      activity_days: {
        Row: {
          day: string
          id: string
          kind: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          day: string
          id?: string
          kind: string
          organization_id: string
        }
        Update: {
          day?: string
          id?: string
          kind?: string
          organization_id?: string
        }
        Relationships: [
          { foreignKeyName: "activity_days_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      ai_agents: {
        Row: {
          allowed_tools: string[]
          key: string
          name: string
          responsibility: string
        }
        ComputedFields: never
        Insert: {
          allowed_tools: string[]
          key: string
          name: string
          responsibility: string
        }
        Update: {
          allowed_tools?: string[]
          key?: string
          name?: string
          responsibility?: string
        }
        Relationships: []
      }
      ai_insights: {
        Row: {
          agent_key: string
          approved_at: string | null
          approved_by: string | null
          claim: string
          created_at: string
          created_by: string | null
          evidence_count: number
          id: string
          narrative_mode: string
          organization_id: string
          output: NonNullable<Json>
          verified: boolean
        }
        ComputedFields: never
        Insert: {
          agent_key: string
          approved_at?: string | null
          approved_by?: string | null
          claim: string
          created_at?: string
          created_by?: string | null
          evidence_count?: number
          id?: string
          narrative_mode?: string
          organization_id: string
          output: NonNullable<Json>
          verified?: boolean
        }
        Update: {
          agent_key?: string
          approved_at?: string | null
          approved_by?: string | null
          claim?: string
          created_at?: string
          created_by?: string | null
          evidence_count?: number
          id?: string
          narrative_mode?: string
          organization_id?: string
          output?: NonNullable<Json>
          verified?: boolean
        }
        Relationships: [
          { foreignKeyName: "ai_insights_agent_key_fkey"; columns: ["agent_key"]; isOneToOne: false; referencedRelation: "ai_agents"; referencedColumns: ["key"] },
          { foreignKeyName: "ai_insights_approved_by_fkey"; columns: ["approved_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_insights_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "ai_insights_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      ai_usage: {
        Row: {
          agent_key: string
          cached_tokens: number
          cost_microusd: number | null
          created_at: string
          duration_ms: number | null
          id: string
          input_tokens: number
          model: string
          organization_id: string
          output_tokens: number
          provider: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_key: string
          cached_tokens?: number
          cost_microusd?: number | null
          created_at?: string
          duration_ms?: number | null
          id?: string
          input_tokens?: number
          model: string
          organization_id: string
          output_tokens?: number
          provider: string
          status?: string
          user_id?: string | null
        }
        Update: {
          agent_key?: string
          cached_tokens?: number
          cost_microusd?: number | null
          created_at?: string
          duration_ms?: number | null
          id?: string
          input_tokens?: number
          model?: string
          organization_id?: string
          output_tokens?: number
          provider?: string
          status?: string
          user_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "ai_usage_agent_key_fkey"; columns: ["agent_key"]; isOneToOne: false; referencedRelation: "ai_agents"; referencedColumns: ["key"] },
          { foreignKeyName: "ai_usage_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          actor_kind: string
          created_at: string
          id: number
          metadata: NonNullable<Json>
          organization_id: string | null
          target_id: string | null
          target_table: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_kind?: string
          created_at?: string
          id?: number
          metadata?: NonNullable<Json>
          organization_id?: string | null
          target_id?: string | null
          target_table?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_kind?: string
          created_at?: string
          id?: number
          metadata?: NonNullable<Json>
          organization_id?: string | null
          target_id?: string | null
          target_table?: string | null
        }
        Relationships: [
          { foreignKeyName: "audit_logs_actor_id_fkey"; columns: ["actor_id"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "audit_logs_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      billing_events: {
        Row: {
          created_at: string
          id: string
          organization_id: string
          outcome: string
          plan: string | null
          status: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          organization_id: string
          outcome: string
          plan?: string | null
          status?: string | null
          type: string
        }
        Update: {
          created_at?: string
          id?: string
          organization_id?: string
          outcome?: string
          plan?: string | null
          status?: string | null
          type?: string
        }
        Relationships: [
          { foreignKeyName: "billing_events_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      collection_contacts: {
        Row: {
          channel: string
          created_at: string
          created_by: string | null
          customer_id: string
          id: string
          invoice_id: string | null
          note: string | null
          organization_id: string
          outcome: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          created_at?: string
          created_by?: string | null
          customer_id: string
          id?: string
          invoice_id?: string | null
          note?: string | null
          organization_id: string
          outcome: string
        }
        Update: {
          channel?: string
          created_at?: string
          created_by?: string | null
          customer_id?: string
          id?: string
          invoice_id?: string | null
          note?: string | null
          organization_id?: string
          outcome?: string
        }
        Relationships: [
          { foreignKeyName: "collection_contacts_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "collection_contacts_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "collection_contacts_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      collection_tasks: {
        Row: {
          assigned_to: string | null
          created_at: string
          created_by: string | null
          customer_id: string
          done_at: string | null
          done_by: string | null
          follow_up_on: string
          id: string
          note: string | null
          organization_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string
          created_by?: string | null
          customer_id: string
          done_at?: string | null
          done_by?: string | null
          follow_up_on: string
          id?: string
          note?: string | null
          organization_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string
          done_at?: string | null
          done_by?: string | null
          follow_up_on?: string
          id?: string
          note?: string | null
          organization_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "collection_tasks_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "collection_tasks_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      customers: {
        Row: {
          contact_name: string | null
          country: string | null
          created_at: string
          default_currency: string | null
          email: string | null
          id: string
          name: string
          organization_id: string
          payment_terms_days: number
          phone: string | null
          preferred_language: string | null
          reminders_stopped_at: string | null
          reminders_stopped_reason: string | null
          tax_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          contact_name?: string | null
          country?: string | null
          created_at?: string
          default_currency?: string | null
          email?: string | null
          id?: string
          name: string
          organization_id: string
          payment_terms_days?: number
          phone?: string | null
          preferred_language?: string | null
          reminders_stopped_at?: string | null
          reminders_stopped_reason?: string | null
          tax_id?: string | null
          updated_at?: string
        }
        Update: {
          contact_name?: string | null
          country?: string | null
          created_at?: string
          default_currency?: string | null
          email?: string | null
          id?: string
          name?: string
          organization_id?: string
          payment_terms_days?: number
          phone?: string | null
          preferred_language?: string | null
          reminders_stopped_at?: string | null
          reminders_stopped_reason?: string | null
          tax_id?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "customers_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      deletion_requests: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          due_at: string
          id: string
          kind: string
          organization_id: string | null
          organization_name: string | null
          reason: string | null
          requested_at: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          due_at?: string
          id?: string
          kind: string
          organization_id?: string | null
          organization_name?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          user_id: string
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          due_at?: string
          id?: string
          kind?: string
          organization_id?: string | null
          organization_name?: string | null
          reason?: string | null
          requested_at?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      document_extractions: {
        Row: {
          confirmed_kind: string | null
          created_at: string
          created_by: string | null
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          document_number: string | null
          document_uuid: string | null
          error_code: string | null
          extracted: NonNullable<Json>
          format: string
          id: string
          imported_file_id: string
          invoice_id: string | null
          issues: NonNullable<Json>
          organization_id: string
          parser_version: string
          status: string
          suggested_kind: string | null
          suggestion_basis: string | null
        }
        ComputedFields: never
        Insert: {
          confirmed_kind?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          document_number?: string | null
          document_uuid?: string | null
          error_code?: string | null
          extracted?: NonNullable<Json>
          format: string
          id?: string
          imported_file_id: string
          invoice_id?: string | null
          issues?: NonNullable<Json>
          organization_id: string
          parser_version: string
          status?: string
          suggested_kind?: string | null
          suggestion_basis?: string | null
        }
        Update: {
          confirmed_kind?: string | null
          created_at?: string
          created_by?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          document_number?: string | null
          document_uuid?: string | null
          error_code?: string | null
          extracted?: NonNullable<Json>
          format?: string
          id?: string
          imported_file_id?: string
          invoice_id?: string | null
          issues?: NonNullable<Json>
          organization_id?: string
          parser_version?: string
          status?: string
          suggested_kind?: string | null
          suggestion_basis?: string | null
        }
        Relationships: [
          { foreignKeyName: "document_extractions_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "document_extractions_decided_by_fkey"; columns: ["decided_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "document_extractions_imported_file_id_fkey"; columns: ["imported_file_id"]; isOneToOne: false; referencedRelation: "imported_files"; referencedColumns: ["id"] },
          { foreignKeyName: "document_extractions_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "document_extractions_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      email_messages: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          body: string | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          error_code: string | null
          finished_at: string | null
          id: string
          invoice_ids: string[]
          kind: string
          language: string | null
          organization_id: string
          provider_message_id: string | null
          recipient: string
          stage: string | null
          status: string
          subject: string
          version: number
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          body?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          invoice_ids?: string[]
          kind: string
          language?: string | null
          organization_id: string
          provider_message_id?: string | null
          recipient: string
          stage?: string | null
          status?: string
          subject: string
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          body?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          error_code?: string | null
          finished_at?: string | null
          id?: string
          invoice_ids?: string[]
          kind?: string
          language?: string | null
          organization_id?: string
          provider_message_id?: string | null
          recipient?: string
          stage?: string | null
          status?: string
          subject?: string
          version?: number
        }
        Relationships: [
          { foreignKeyName: "email_messages_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "email_messages_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      evidence_records: {
        Row: {
          assumptions: NonNullable<Json>
          calculation_method: string
          created_at: string
          detail: string | null
          forecast_id: string | null
          id: string
          insight_id: string | null
          label: string | null
          model_version_id: string | null
          organization_id: string
          result: Json | null
          risk_event_id: string | null
          source_id: string
          source_table: string
        }
        ComputedFields: never
        Insert: {
          assumptions?: NonNullable<Json>
          calculation_method: string
          created_at?: string
          detail?: string | null
          forecast_id?: string | null
          id?: string
          insight_id?: string | null
          label?: string | null
          model_version_id?: string | null
          organization_id: string
          result?: Json | null
          risk_event_id?: string | null
          source_id: string
          source_table: string
        }
        Update: {
          assumptions?: NonNullable<Json>
          calculation_method?: string
          created_at?: string
          detail?: string | null
          forecast_id?: string | null
          id?: string
          insight_id?: string | null
          label?: string | null
          model_version_id?: string | null
          organization_id?: string
          result?: Json | null
          risk_event_id?: string | null
          source_id?: string
          source_table?: string
        }
        Relationships: [
          { foreignKeyName: "evidence_records_forecast_id_fkey"; columns: ["forecast_id"]; isOneToOne: false; referencedRelation: "financial_forecasts"; referencedColumns: ["id"] },
          { foreignKeyName: "evidence_records_insight_id_fkey"; columns: ["insight_id"]; isOneToOne: false; referencedRelation: "ai_insights"; referencedColumns: ["id"] },
          { foreignKeyName: "evidence_records_model_version_id_fkey"; columns: ["model_version_id"]; isOneToOne: false; referencedRelation: "model_versions"; referencedColumns: ["id"] },
          { foreignKeyName: "evidence_records_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "evidence_records_risk_event_id_fkey"; columns: ["risk_event_id"]; isOneToOne: false; referencedRelation: "risk_events"; referencedColumns: ["id"] },
        ]
      }
      exchange_rates: {
        Row: {
          base: string
          id: number
          is_simulated: boolean
          quote: string
          rate: number
          rate_date: string
          source: string
        }
        ComputedFields: never
        Insert: {
          base: string
          id?: number
          is_simulated?: boolean
          quote: string
          rate: number
          rate_date: string
          source: string
        }
        Update: {
          base?: string
          id?: number
          is_simulated?: boolean
          quote?: string
          rate?: number
          rate_date?: string
          source?: string
        }
        Relationships: []
      }
      financial_accounts: {
        Row: {
          created_at: string
          currency: string
          id: string
          kind: string
          name: string
          opening_balance_date: string
          opening_balance_minor: number
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency: string
          id?: string
          kind: string
          name: string
          opening_balance_date?: string
          opening_balance_minor?: number
          organization_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string
          id?: string
          kind?: string
          name?: string
          opening_balance_date?: string
          opening_balance_minor?: number
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "financial_accounts_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      financial_forecasts: {
        Row: {
          as_of: string | null
          assumptions: NonNullable<Json>
          base_currency: string
          created_at: string
          created_by: string | null
          horizon_days: number
          id: string
          inputs: NonNullable<Json>
          label: string | null
          method: string | null
          model_version_id: string | null
          opening_balance_minor: number | null
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          as_of?: string | null
          assumptions?: NonNullable<Json>
          base_currency: string
          created_at?: string
          created_by?: string | null
          horizon_days: number
          id?: string
          inputs?: NonNullable<Json>
          label?: string | null
          method?: string | null
          model_version_id?: string | null
          opening_balance_minor?: number | null
          organization_id: string
        }
        Update: {
          as_of?: string | null
          assumptions?: NonNullable<Json>
          base_currency?: string
          created_at?: string
          created_by?: string | null
          horizon_days?: number
          id?: string
          inputs?: NonNullable<Json>
          label?: string | null
          method?: string | null
          model_version_id?: string | null
          opening_balance_minor?: number | null
          organization_id?: string
        }
        Relationships: [
          { foreignKeyName: "financial_forecasts_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "financial_forecasts_model_version_id_fkey"; columns: ["model_version_id"]; isOneToOne: false; referencedRelation: "model_versions"; referencedColumns: ["id"] },
          { foreignKeyName: "financial_forecasts_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      financial_scenarios: {
        Row: {
          assumptions: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          name: string
          organization_id: string
          result_summary: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assumptions: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          organization_id: string
          result_summary?: Json | null
          updated_at?: string
        }
        Update: {
          assumptions?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          organization_id?: string
          result_summary?: Json | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "financial_scenarios_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "financial_scenarios_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      forecast_invoice_expectations: {
        Row: {
          amount_minor: number
          basis: string
          created_at: string
          currency: string
          expected_on: string | null
          forecast_id: string
          id: string
          invoice_id: string
          organization_id: string
          promise_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          basis: string
          created_at?: string
          currency: string
          expected_on?: string | null
          forecast_id: string
          id?: string
          invoice_id: string
          organization_id: string
          promise_id?: string | null
        }
        Update: {
          amount_minor?: number
          basis?: string
          created_at?: string
          currency?: string
          expected_on?: string | null
          forecast_id?: string
          id?: string
          invoice_id?: string
          organization_id?: string
          promise_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "forecast_invoice_expectations_forecast_id_fkey"; columns: ["forecast_id"]; isOneToOne: false; referencedRelation: "financial_forecasts"; referencedColumns: ["id"] },
          { foreignKeyName: "forecast_invoice_expectations_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "forecast_invoice_expectations_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "forecast_invoice_expectations_promise_id_fkey"; columns: ["promise_id"]; isOneToOne: false; referencedRelation: "payment_promises"; referencedColumns: ["id"] },
        ]
      }
      forecast_predictions: {
        Row: {
          actual_net_minor: number | null
          forecast_id: string
          id: number
          inflow_minor: number | null
          organization_id: string
          outflow_minor: number | null
          period_start: string
          predicted_balance_minor: number
          predicted_net_minor: number
        }
        ComputedFields: never
        Insert: {
          actual_net_minor?: number | null
          forecast_id: string
          id?: number
          inflow_minor?: number | null
          organization_id: string
          outflow_minor?: number | null
          period_start: string
          predicted_balance_minor: number
          predicted_net_minor: number
        }
        Update: {
          actual_net_minor?: number | null
          forecast_id?: string
          id?: number
          inflow_minor?: number | null
          organization_id?: string
          outflow_minor?: number | null
          period_start?: string
          predicted_balance_minor?: number
          predicted_net_minor?: number
        }
        Relationships: [
          { foreignKeyName: "forecast_predictions_forecast_id_fkey"; columns: ["forecast_id"]; isOneToOne: false; referencedRelation: "financial_forecasts"; referencedColumns: ["id"] },
          { foreignKeyName: "forecast_predictions_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      imported_files: {
        Row: {
          created_at: string
          error_summary: string | null
          id: string
          kind: string | null
          mime_type: string
          organization_id: string
          original_name: string
          row_count: number | null
          sha256: string
          size_bytes: number
          status: Database["public"]["Enums"]["import_status"]
          storage_path: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_summary?: string | null
          id?: string
          kind?: string | null
          mime_type: string
          organization_id: string
          original_name: string
          row_count?: number | null
          sha256: string
          size_bytes: number
          status?: Database["public"]["Enums"]["import_status"]
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string
          error_summary?: string | null
          id?: string
          kind?: string | null
          mime_type?: string
          organization_id?: string
          original_name?: string
          row_count?: number | null
          sha256?: string
          size_bytes?: number
          status?: Database["public"]["Enums"]["import_status"]
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          { foreignKeyName: "imported_files_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "imported_files_uploaded_by_fkey"; columns: ["uploaded_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
        ]
      }
      invoice_disputes: {
        Row: {
          amount_minor: number | null
          closed_at: string | null
          closed_by: string | null
          customer_id: string
          id: string
          invoice_id: string
          note: string | null
          opened_at: string
          opened_by: string | null
          organization_id: string
          outcome: string | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          amount_minor?: number | null
          closed_at?: string | null
          closed_by?: string | null
          customer_id: string
          id?: string
          invoice_id: string
          note?: string | null
          opened_at?: string
          opened_by?: string | null
          organization_id: string
          outcome?: string | null
          reason: string
        }
        Update: {
          amount_minor?: number | null
          closed_at?: string | null
          closed_by?: string | null
          customer_id?: string
          id?: string
          invoice_id?: string
          note?: string | null
          opened_at?: string
          opened_by?: string | null
          organization_id?: string
          outcome?: string | null
          reason?: string
        }
        Relationships: [
          { foreignKeyName: "invoice_disputes_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "invoice_disputes_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "invoice_disputes_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      invoice_items: {
        Row: {
          description: string
          id: string
          invoice_id: string
          line_total_minor: number
          organization_id: string
          quantity: number
          unit_price_minor: number
        }
        ComputedFields: never
        Insert: {
          description: string
          id?: string
          invoice_id: string
          line_total_minor: number
          organization_id: string
          quantity?: number
          unit_price_minor: number
        }
        Update: {
          description?: string
          id?: string
          invoice_id?: string
          line_total_minor?: number
          organization_id?: string
          quantity?: number
          unit_price_minor?: number
        }
        Relationships: [
          { foreignKeyName: "invoice_items_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "invoice_items_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      invoices: {
        Row: {
          created_at: string
          currency: string
          customer_id: string | null
          due_date: string
          external_uuid: string | null
          id: string
          imported_file_id: string | null
          issue_date: string
          kind: Database["public"]["Enums"]["invoice_kind"]
          number: string
          organization_id: string
          status: Database["public"]["Enums"]["invoice_status"]
          subtotal_minor: number
          supplier_id: string | null
          tax_minor: number
          total_minor: number
          updated_at: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency: string
          customer_id?: string | null
          due_date: string
          external_uuid?: string | null
          id?: string
          imported_file_id?: string | null
          issue_date: string
          kind: Database["public"]["Enums"]["invoice_kind"]
          number: string
          organization_id: string
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal_minor: number
          supplier_id?: string | null
          tax_minor?: number
          total_minor: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          created_at?: string
          currency?: string
          customer_id?: string | null
          due_date?: string
          external_uuid?: string | null
          id?: string
          imported_file_id?: string | null
          issue_date?: string
          kind?: Database["public"]["Enums"]["invoice_kind"]
          number?: string
          organization_id?: string
          status?: Database["public"]["Enums"]["invoice_status"]
          subtotal_minor?: number
          supplier_id?: string | null
          tax_minor?: number
          total_minor?: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          { foreignKeyName: "invoices_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "invoices_imported_file_id_fkey"; columns: ["imported_file_id"]; isOneToOne: false; referencedRelation: "imported_files"; referencedColumns: ["id"] },
          { foreignKeyName: "invoices_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "invoices_supplier_id_fkey"; columns: ["supplier_id"]; isOneToOne: false; referencedRelation: "suppliers"; referencedColumns: ["id"] },
          { foreignKeyName: "invoices_voided_by_fkey"; columns: ["voided_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
        ]
      }
      model_versions: {
        Row: {
          algorithm: string
          id: string
          is_simulated: boolean
          metrics: NonNullable<Json>
          name: string
          trained_at: string | null
          version: string
        }
        ComputedFields: never
        Insert: {
          algorithm: string
          id?: string
          is_simulated?: boolean
          metrics?: NonNullable<Json>
          name: string
          trained_at?: string | null
          version: string
        }
        Update: {
          algorithm?: string
          id?: string
          is_simulated?: boolean
          metrics?: NonNullable<Json>
          name?: string
          trained_at?: string | null
          version?: string
        }
        Relationships: []
      }
      organization_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          organization_id: string
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["org_role"]
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          organization_id: string
          revoked_at?: string | null
          revoked_by?: string | null
          role: Database["public"]["Enums"]["org_role"]
          token_hash: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          organization_id?: string
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["org_role"]
          token_hash?: string
        }
        Relationships: [
          { foreignKeyName: "organization_invitations_accepted_by_fkey"; columns: ["accepted_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "organization_invitations_invited_by_fkey"; columns: ["invited_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "organization_invitations_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "organization_invitations_revoked_by_fkey"; columns: ["revoked_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          organization_id: string
          role: Database["public"]["Enums"]["org_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          organization_id: string
          role?: Database["public"]["Enums"]["org_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          organization_id?: string
          role?: Database["public"]["Enums"]["org_role"]
          user_id?: string
        }
        Relationships: [
          { foreignKeyName: "organization_members_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "organization_members_role_fkey"; columns: ["role"]; isOneToOne: false; referencedRelation: "roles"; referencedColumns: ["key"] },
          { foreignKeyName: "organization_members_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
        ]
      }
      organizations: {
        Row: {
          ai_enabled: boolean
          base_currency: string
          company_size: string | null
          countries: string[]
          created_at: string
          created_by: string | null
          id: string
          industry: string | null
          is_demo: boolean
          name: string
          objectives: string[]
          tax_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_enabled?: boolean
          base_currency?: string
          company_size?: string | null
          countries?: string[]
          created_at?: string
          created_by?: string | null
          id?: string
          industry?: string | null
          is_demo?: boolean
          name: string
          objectives?: string[]
          tax_id?: string | null
          updated_at?: string
        }
        Update: {
          ai_enabled?: boolean
          base_currency?: string
          company_size?: string | null
          countries?: string[]
          created_at?: string
          created_by?: string | null
          id?: string
          industry?: string | null
          is_demo?: boolean
          name?: string
          objectives?: string[]
          tax_id?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "organizations_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
        ]
      }
      payment_promises: {
        Row: {
          amount_minor: number
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          channel: string
          checked_by: string | null
          checked_unpaid_on: string | null
          created_at: string
          created_by: string | null
          currency: string
          customer_id: string
          id: string
          invoice_id: string
          note: string | null
          organization_id: string
          paid_before_minor: number
          promised_on: string
          recorded_on: string
          replaces_id: string | null
          responsible_id: string | null
          superseded_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          channel: string
          checked_by?: string | null
          checked_unpaid_on?: string | null
          created_at?: string
          created_by?: string | null
          currency: string
          customer_id: string
          id?: string
          invoice_id: string
          note?: string | null
          organization_id: string
          paid_before_minor?: number
          promised_on: string
          recorded_on: string
          replaces_id?: string | null
          responsible_id?: string | null
          superseded_at?: string | null
        }
        Update: {
          amount_minor?: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          channel?: string
          checked_by?: string | null
          checked_unpaid_on?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          customer_id?: string
          id?: string
          invoice_id?: string
          note?: string | null
          organization_id?: string
          paid_before_minor?: number
          promised_on?: string
          recorded_on?: string
          replaces_id?: string | null
          responsible_id?: string | null
          superseded_at?: string | null
        }
        Relationships: [
          { foreignKeyName: "payment_promises_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "payment_promises_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "payment_promises_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "payment_promises_replaces_id_fkey"; columns: ["replaces_id"]; isOneToOne: false; referencedRelation: "payment_promises"; referencedColumns: ["id"] },
        ]
      }
      payments: {
        Row: {
          amount_minor: number
          created_at: string
          currency: string
          id: string
          invoice_id: string
          organization_id: string
          paid_on: string
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          transaction_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_minor: number
          created_at?: string
          currency: string
          id?: string
          invoice_id: string
          organization_id: string
          paid_on: string
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          transaction_id?: string | null
        }
        Update: {
          amount_minor?: number
          created_at?: string
          currency?: string
          id?: string
          invoice_id?: string
          organization_id?: string
          paid_on?: string
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          transaction_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "payments_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "payments_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "payments_reversed_by_fkey"; columns: ["reversed_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "payments_transaction_id_fkey"; columns: ["transaction_id"]; isOneToOne: false; referencedRelation: "transactions"; referencedColumns: ["id"] },
        ]
      }
      reconciliation_matches: {
        Row: {
          action: string
          amount_minor: number
          created_at: string
          created_by: string | null
          currency: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          engine_version: string | null
          id: string
          invoice_id: string
          organization_id: string
          payment_id: string | null
          proposed_by: string
          reasons: NonNullable<Json>
          score: number | null
          status: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          amount_minor: number
          created_at?: string
          created_by?: string | null
          currency: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          engine_version?: string | null
          id?: string
          invoice_id: string
          organization_id: string
          payment_id?: string | null
          proposed_by?: string
          reasons?: NonNullable<Json>
          score?: number | null
          status?: string
          transaction_id: string
        }
        Update: {
          action?: string
          amount_minor?: number
          created_at?: string
          created_by?: string | null
          currency?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          engine_version?: string | null
          id?: string
          invoice_id?: string
          organization_id?: string
          payment_id?: string | null
          proposed_by?: string
          reasons?: NonNullable<Json>
          score?: number | null
          status?: string
          transaction_id?: string
        }
        Relationships: [
          { foreignKeyName: "reconciliation_matches_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "reconciliation_matches_decided_by_fkey"; columns: ["decided_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "reconciliation_matches_invoice_id_fkey"; columns: ["invoice_id"]; isOneToOne: false; referencedRelation: "invoices"; referencedColumns: ["id"] },
          { foreignKeyName: "reconciliation_matches_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "reconciliation_matches_payment_id_fkey"; columns: ["payment_id"]; isOneToOne: false; referencedRelation: "payments"; referencedColumns: ["id"] },
          { foreignKeyName: "reconciliation_matches_transaction_id_fkey"; columns: ["transaction_id"]; isOneToOne: false; referencedRelation: "transactions"; referencedColumns: ["id"] },
        ]
      }
      risk_events: {
        Row: {
          confidence: number | null
          detected_at: string
          explanation: string
          fingerprint: string | null
          id: string
          impact_minor: number | null
          last_seen_at: string
          method: string | null
          mitigation: string | null
          organization_id: string
          resolved_at: string | null
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          rule_key: string
          scan_id: string | null
          severity: Database["public"]["Enums"]["risk_severity"]
          status: Database["public"]["Enums"]["risk_status"]
          title: string
          title_key: string | null
          title_params: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          confidence?: number | null
          detected_at?: string
          explanation: string
          fingerprint?: string | null
          id?: string
          impact_minor?: number | null
          last_seen_at?: string
          method?: string | null
          mitigation?: string | null
          organization_id: string
          resolved_at?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          rule_key: string
          scan_id?: string | null
          severity: Database["public"]["Enums"]["risk_severity"]
          status?: Database["public"]["Enums"]["risk_status"]
          title: string
          title_key?: string | null
          title_params?: NonNullable<Json>
        }
        Update: {
          confidence?: number | null
          detected_at?: string
          explanation?: string
          fingerprint?: string | null
          id?: string
          impact_minor?: number | null
          last_seen_at?: string
          method?: string | null
          mitigation?: string | null
          organization_id?: string
          resolved_at?: string | null
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          rule_key?: string
          scan_id?: string | null
          severity?: Database["public"]["Enums"]["risk_severity"]
          status?: Database["public"]["Enums"]["risk_status"]
          title?: string
          title_key?: string | null
          title_params?: NonNullable<Json>
        }
        Relationships: [
          { foreignKeyName: "risk_events_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_events_reviewed_by_fkey"; columns: ["reviewed_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_events_scan_id_fkey"; columns: ["scan_id"]; isOneToOne: false; referencedRelation: "risk_scans"; referencedColumns: ["id"] },
        ]
      }
      risk_findings: {
        Row: {
          content: NonNullable<Json>
          engine_version: string
          found_at: string
          id: string
          organization_id: string
          risk_event_id: string
          scan_id: string | null
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          engine_version: string
          found_at?: string
          id?: string
          organization_id: string
          risk_event_id: string
          scan_id?: string | null
        }
        Update: {
          content?: NonNullable<Json>
          engine_version?: string
          found_at?: string
          id?: string
          organization_id?: string
          risk_event_id?: string
          scan_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "risk_findings_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_findings_risk_event_id_fkey"; columns: ["risk_event_id"]; isOneToOne: false; referencedRelation: "risk_events"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_findings_scan_id_fkey"; columns: ["scan_id"]; isOneToOne: false; referencedRelation: "risk_scans"; referencedColumns: ["id"] },
        ]
      }
      risk_notes: {
        Row: {
          author_id: string | null
          body: string | null
          created_at: string
          id: string
          kind: string
          organization_id: string
          risk_event_id: string
          status: Database["public"]["Enums"]["risk_status"] | null
        }
        ComputedFields: never
        Insert: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          kind: string
          organization_id: string
          risk_event_id: string
          status?: Database["public"]["Enums"]["risk_status"] | null
        }
        Update: {
          author_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          organization_id?: string
          risk_event_id?: string
          status?: Database["public"]["Enums"]["risk_status"] | null
        }
        Relationships: [
          { foreignKeyName: "risk_notes_author_id_fkey"; columns: ["author_id"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_notes_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_notes_risk_event_id_fkey"; columns: ["risk_event_id"]; isOneToOne: false; referencedRelation: "risk_events"; referencedColumns: ["id"] },
        ]
      }
      risk_scans: {
        Row: {
          as_of: string
          created_at: string
          created_by: string | null
          engine_version: string
          id: string
          organization_id: string
          risk_count: number
          score: number
        }
        ComputedFields: never
        Insert: {
          as_of: string
          created_at?: string
          created_by?: string | null
          engine_version: string
          id?: string
          organization_id: string
          risk_count: number
          score: number
        }
        Update: {
          as_of?: string
          created_at?: string
          created_by?: string | null
          engine_version?: string
          id?: string
          organization_id?: string
          risk_count?: number
          score?: number
        }
        Relationships: [
          { foreignKeyName: "risk_scans_created_by_fkey"; columns: ["created_by"]; isOneToOne: false; referencedRelation: "users"; referencedColumns: ["id"] },
          { foreignKeyName: "risk_scans_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      roles: {
        Row: {
          can_manage_members: boolean
          can_write_financials: boolean
          description: string
          key: Database["public"]["Enums"]["org_role"]
        }
        ComputedFields: never
        Insert: {
          can_manage_members: boolean
          can_write_financials: boolean
          description: string
          key: Database["public"]["Enums"]["org_role"]
        }
        Update: {
          can_manage_members?: boolean
          can_write_financials?: boolean
          description?: string
          key?: Database["public"]["Enums"]["org_role"]
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at: string | null
          current_period_end: string | null
          organization_id: string
          plan: string
          provider: string | null
          provider_customer: string | null
          provider_ref: string | null
          provider_status: string | null
          status: string
          synced_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at?: string | null
          current_period_end?: string | null
          organization_id: string
          plan?: string
          provider?: string | null
          provider_customer?: string | null
          provider_ref?: string | null
          provider_status?: string | null
          status?: string
          synced_at?: string | null
          updated_at?: string
        }
        Update: {
          cancel_at?: string | null
          current_period_end?: string | null
          organization_id?: string
          plan?: string
          provider?: string | null
          provider_customer?: string | null
          provider_ref?: string | null
          provider_status?: string | null
          status?: string
          synced_at?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "subscriptions_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: true; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      suppliers: {
        Row: {
          country: string | null
          created_at: string
          default_currency: string | null
          id: string
          name: string
          organization_id: string
          payment_terms_days: number
          tax_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          country?: string | null
          created_at?: string
          default_currency?: string | null
          id?: string
          name: string
          organization_id: string
          payment_terms_days?: number
          tax_id?: string | null
          updated_at?: string
        }
        Update: {
          country?: string | null
          created_at?: string
          default_currency?: string | null
          id?: string
          name?: string
          organization_id?: string
          payment_terms_days?: number
          tax_id?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "suppliers_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      transactions: {
        Row: {
          account_id: string | null
          amount_minor: number
          booked_on: string
          category: string
          counterparty: string | null
          created_at: string
          currency: string
          customer_id: string | null
          dedupe_hash: string
          description: string | null
          direction: Database["public"]["Enums"]["txn_direction"]
          id: string
          imported_file_id: string | null
          is_recurring: boolean
          organization_id: string
          source: string
          supplier_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount_minor: number
          booked_on: string
          category?: string
          counterparty?: string | null
          created_at?: string
          currency: string
          customer_id?: string | null
          dedupe_hash: string
          description?: string | null
          direction: Database["public"]["Enums"]["txn_direction"]
          id?: string
          imported_file_id?: string | null
          is_recurring?: boolean
          organization_id: string
          source?: string
          supplier_id?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          amount_minor?: number
          booked_on?: string
          category?: string
          counterparty?: string | null
          created_at?: string
          currency?: string
          customer_id?: string | null
          dedupe_hash?: string
          description?: string | null
          direction?: Database["public"]["Enums"]["txn_direction"]
          id?: string
          imported_file_id?: string | null
          is_recurring?: boolean
          organization_id?: string
          source?: string
          supplier_id?: string | null
          updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "transactions_account_id_fkey"; columns: ["account_id"]; isOneToOne: false; referencedRelation: "financial_accounts"; referencedColumns: ["id"] },
          { foreignKeyName: "transactions_customer_id_fkey"; columns: ["customer_id"]; isOneToOne: false; referencedRelation: "customers"; referencedColumns: ["id"] },
          { foreignKeyName: "transactions_imported_file_id_fkey"; columns: ["imported_file_id"]; isOneToOne: false; referencedRelation: "imported_files"; referencedColumns: ["id"] },
          { foreignKeyName: "transactions_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
          { foreignKeyName: "transactions_supplier_id_fkey"; columns: ["supplier_id"]; isOneToOne: false; referencedRelation: "suppliers"; referencedColumns: ["id"] },
        ]
      }
      usage_records: {
        Row: {
          id: number
          metric: string
          organization_id: string
          quantity: number
          recorded_at: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          metric: string
          organization_id: string
          quantity: number
          recorded_at?: string
        }
        Update: {
          id?: number
          metric?: string
          organization_id?: string
          quantity?: number
          recorded_at?: string
        }
        Relationships: [
          { foreignKeyName: "usage_records_organization_id_fkey"; columns: ["organization_id"]; isOneToOne: false; referencedRelation: "organizations"; referencedColumns: ["id"] },
        ]
      }
      users: {
        Row: {
          created_at: string
          email: string
          full_name: string | null
          id: string
          locale: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          full_name?: string | null
          id: string
          locale?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string
          full_name?: string | null
          id?: string
          locale?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      accept_invitation: { Args: { p_token: string | null }; Returns: string }
      apply_subscription: { Args: { p_cancel_at: string | null; p_customer: string | null; p_event_id: string | null; p_event_type: string | null; p_fetched_at: string | null; p_org: string | null; p_period_end: string | null; p_plan: string | null; p_provider_status: string | null; p_subscription: string | null }; Returns: string }
      approve_reconciliation_match: { Args: { match_id: string | null; note?: string | null }; Returns: string }
      approve_reminder: { Args: { p_id: string | null; p_version: number | null }; Returns: { body: string; recipient: string; subject: string }[] }
      begin_ai_call: { Args: { p_agent: string | null; p_model: string | null; p_org: string | null; p_provider: string | null }; Returns: { call_id: string; state: string }[] }
      begin_email: { Args: { p_body?: string | null; p_customer?: string | null; p_kind: string | null; p_org: string | null; p_recipient: string | null; p_subject: string | null }; Returns: string }
      cancel_deletion: { Args: { p_id: string | null }; Returns: undefined }
      cancel_promise: { Args: { p_id: string | null; p_reason: string | null }; Returns: undefined }
      cancel_reminder: { Args: { p_id: string | null }; Returns: undefined }
      change_member_role: { Args: { p_org: string | null; p_role: Database["public"]["Enums"]["org_role"] | null; p_user: string | null }; Returns: undefined }
      close_dispute: { Args: { p_id: string | null; p_outcome: string | null }; Returns: undefined }
      comment_risk: { Args: { p_body: string | null; p_id: string | null }; Returns: undefined }
      complete_collection_task: { Args: { p_id: string | null }; Returns: undefined }
      confirm_document: { Args: { p_currency: string | null; p_due: string | null; p_id: string | null; p_issue: string | null; p_kind: Database["public"]["Enums"]["invoice_kind"] | null; p_new_party?: boolean | null; p_note?: string | null; p_number: string | null; p_party: string | null; p_party_id?: string | null; p_party_tax_id: string | null; p_subtotal: number | null; p_tax: number | null }; Returns: string }
      confirm_document_extraction: { Args: { p_currency: string | null; p_due: string | null; p_id: string | null; p_issue: string | null; p_kind: Database["public"]["Enums"]["invoice_kind"] | null; p_note?: string | null; p_number: string | null; p_party: string | null; p_party_tax_id: string | null; p_subtotal: number | null; p_tax: number | null }; Returns: string }
      confirm_promise_unpaid: { Args: { p_id: string | null }; Returns: undefined }
      consume_rate_limit: { Args: { p_bucket: string | null }; Returns: number }
      create_invitation: { Args: { p_email: string | null; p_org: string | null; p_role: Database["public"]["Enums"]["org_role"] | null }; Returns: string }
      finish_ai_call: { Args: { p_cached: number | null; p_cost: number | null; p_id: string | null; p_input: number | null; p_model: string | null; p_ms: number | null; p_output: number | null; p_status: string | null }; Returns: boolean }
      finish_email: { Args: { p_error?: string | null; p_id: string | null; p_message_id?: string | null; p_ok: boolean | null }; Returns: boolean }
      generate_mfa_recovery_codes: { Args: Record<PropertyKey, never>; Returns: string[] }
      has_org_role: { Args: { allowed: Database["public"]["Enums"]["org_role"][] | null; org: string | null }; Returns: boolean }
      invitation_preview: { Args: { p_token: string | null }; Returns: { email: string; email_matches: boolean; expires_at: string; organization_name: string; role: Database["public"]["Enums"]["org_role"]; state: string }[] }
      is_org_member: { Args: { org: string | null }; Returns: boolean }
      leave_organization: { Args: { p_org: string | null }; Returns: undefined }
      log_contact: { Args: { p_channel: string | null; p_customer: string | null; p_invoice?: string | null; p_note?: string | null; p_outcome: string | null }; Returns: string }
      mark_results_opened: { Args: { p_org: string | null }; Returns: undefined }
      mfa_recovery_codes_left: { Args: Record<PropertyKey, never>; Returns: number }
      mfa_satisfied: { Args: Record<PropertyKey, never>; Returns: boolean }
      open_dispute: { Args: { p_amount?: number | null; p_invoice: string | null; p_note?: string | null; p_reason: string | null }; Returns: string }
      plan_usage: { Args: { p_org: string | null }; Returns: { max_allowed: number; metric: string; used: number }[] }
      record_agent_run: { Args: { p_agent: string | null; p_claim: string | null; p_evidence: Json | null; p_method: string | null; p_org: string | null; p_output: Json | null }; Returns: { evidence_count: number; insight_id: string }[] }
      record_audit_event: { Args: { p_action: string | null; p_details?: Json | null; p_org: string | null; p_target?: string | null }; Returns: undefined }
      record_promises: { Args: { p_channel: string | null; p_customer: string | null; p_items: Json | null; p_note?: string | null; p_responsible?: string | null }; Returns: string[] }
      record_risk_scan: { Args: { p_as_of: string | null; p_engine: string | null; p_org: string | null; p_risks: Json | null; p_score: number | null }; Returns: Json }
      reject_document_extraction: { Args: { p_id: string | null; p_note?: string | null }; Returns: undefined }
      reject_reconciliation_match: { Args: { match_id: string | null; note?: string | null }; Returns: undefined }
      remove_member: { Args: { p_org: string | null; p_user: string | null }; Returns: undefined }
      request_deletion: { Args: { p_kind: string | null; p_org?: string | null; p_reason?: string | null }; Returns: string }
      reschedule_promise: { Args: { p_amount: number | null; p_date: string | null; p_id: string | null; p_note?: string | null }; Returns: string }
      reverse_payment: { Args: { p_id: string | null; p_reason: string | null }; Returns: undefined }
      review_risk: { Args: { p_id: string | null; p_note?: string | null; p_status: Database["public"]["Enums"]["risk_status"] | null }; Returns: undefined }
      revoke_invitation: { Args: { p_id: string | null }; Returns: undefined }
      save_forecast_snapshot: { Args: { p_as_of: string | null; p_assumptions: Json | null; p_currency: string | null; p_evidence: Json | null; p_horizon_days: number | null; p_inputs: Json | null; p_label: string | null; p_method: string | null; p_opening: number | null; p_org: string | null; p_weeks: Json | null }; Returns: string }
      save_forecast_with_expectations: { Args: { p_as_of: string | null; p_assumptions: Json | null; p_currency: string | null; p_evidence: Json | null; p_expectations: Json | null; p_horizon_days: number | null; p_inputs: Json | null; p_label: string | null; p_method: string | null; p_opening: number | null; p_org: string | null; p_weeks: Json | null }; Returns: string }
      save_reminder: { Args: { p_body: string | null; p_customer: string | null; p_id: string | null; p_invoices: string[] | null; p_language: string | null; p_recipient: string | null; p_stage: string | null; p_subject: string | null }; Returns: { id: string; version: number }[] }
      set_collection_task: { Args: { p_assigned: string | null; p_customer: string | null; p_follow_up: string | null; p_note?: string | null }; Returns: string }
      set_reminders: { Args: { p_customer: string | null; p_reason?: string | null; p_stopped: boolean | null }; Returns: undefined }
      system_health: { Args: Record<PropertyKey, never>; Returns: Json }
      use_mfa_recovery_code: { Args: { p_code: string | null }; Returns: string }
      void_invoice: { Args: { p_id: string | null; p_reason: string | null }; Returns: undefined }
    }
    Enums: {
      import_status: "uploaded" | "parsed" | "needs_review" | "committed" | "failed"
      invoice_kind: "receivable" | "payable"
      invoice_status: "draft" | "open" | "partially_paid" | "paid" | "void"
      org_role: "owner" | "admin" | "finance_manager" | "analyst" | "viewer"
      risk_severity: "low" | "medium" | "high" | "critical"
      risk_status: "open" | "acknowledged" | "mitigated" | "dismissed"
      txn_direction: "inflow" | "outflow"
    }
    CompositeTypes: { [_ in never]: never }
  }
}

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"]
export type TablesInsert<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Update"]
export type Enums<T extends keyof Database["public"]["Enums"]> = Database["public"]["Enums"][T]
