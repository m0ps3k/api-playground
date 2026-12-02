FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG SERVICE
WORKDIR /src
COPY platform .
RUN dotnet publish "${SERVICE}/${SERVICE}.Api.csproj" -c Release -o /app
FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
ARG SERVICE
ENV SERVICE_DLL="${SERVICE}.Api.dll" ASPNETCORE_HTTP_PORTS=8080
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/* && mkdir -p /keys/private /keys/public && chown -R app:app /keys
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
ENTRYPOINT ["sh", "-c", "exec dotnet \"$SERVICE_DLL\""]
