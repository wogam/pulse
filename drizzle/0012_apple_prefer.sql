CREATE TABLE "apple_values" (
	"user_id" integer NOT NULL,
	"day" date NOT NULL,
	"key" text NOT NULL,
	"value" double precision NOT NULL,
	"google" double precision,
	CONSTRAINT "apple_values_user_id_day_key_pk" PRIMARY KEY("user_id","day","key")
);
--> statement-breakpoint
ALTER TABLE "apple_settings" ADD COLUMN "prefer" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "daily_metrics" ADD COLUMN "google_fields" jsonb;--> statement-breakpoint
ALTER TABLE "apple_values" ADD CONSTRAINT "apple_values_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;