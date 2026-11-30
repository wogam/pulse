CREATE TABLE "apple_fill" (
	"user_id" integer NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"ts" bigint[] NOT NULL,
	CONSTRAINT "apple_fill_user_id_day_kind_pk" PRIMARY KEY("user_id","day","kind")
);
--> statement-breakpoint
CREATE TABLE "apple_samples" (
	"user_id" integer NOT NULL,
	"uuid" text NOT NULL,
	"type" text NOT NULL,
	"start_ts" bigint NOT NULL,
	"end_ts" bigint NOT NULL,
	"value" double precision NOT NULL,
	"bundle" text,
	"device" text,
	CONSTRAINT "apple_samples_user_id_uuid_pk" PRIMARY KEY("user_id","uuid")
);
--> statement-breakpoint
CREATE TABLE "apple_settings" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"forward_to_google" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apple_sleep" (
	"user_id" integer NOT NULL,
	"uuid" text NOT NULL,
	"start_ts" bigint NOT NULL,
	"end_ts" bigint NOT NULL,
	"stage" text NOT NULL,
	"bundle" text,
	"device" text,
	CONSTRAINT "apple_sleep_user_id_uuid_pk" PRIMARY KEY("user_id","uuid")
);
--> statement-breakpoint
CREATE TABLE "apple_workouts" (
	"user_id" integer NOT NULL,
	"uuid" text NOT NULL,
	"start_ts" bigint NOT NULL,
	"end_ts" bigint NOT NULL,
	"type" text NOT NULL,
	"name" text,
	"calories" double precision,
	"distance_m" double precision,
	"bundle" text,
	CONSTRAINT "apple_workouts_user_id_uuid_pk" PRIMARY KEY("user_id","uuid")
);
--> statement-breakpoint
ALTER TABLE "daily_metrics" ADD COLUMN "apple_fields" jsonb;--> statement-breakpoint
ALTER TABLE "apple_fill" ADD CONSTRAINT "apple_fill_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apple_samples" ADD CONSTRAINT "apple_samples_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apple_settings" ADD CONSTRAINT "apple_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apple_sleep" ADD CONSTRAINT "apple_sleep_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apple_workouts" ADD CONSTRAINT "apple_workouts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apple_samples_type_ts" ON "apple_samples" USING btree ("user_id","type","start_ts");--> statement-breakpoint
CREATE INDEX "apple_sleep_ts" ON "apple_sleep" USING btree ("user_id","start_ts");--> statement-breakpoint
CREATE INDEX "apple_workouts_ts" ON "apple_workouts" USING btree ("user_id","start_ts");