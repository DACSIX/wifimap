<?xml version="1.0" encoding="UTF-8"?>
<!-- WiFiMap Bucaramanga · Límite municipal (wifimap:LimiteMunicipal4326) -->
<StyledLayerDescriptor version="1.0.0"
  xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc"
  xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.opengis.net/sld http://schemas.opengis.net/sld/1.0.0/StyledLayerDescriptor.xsd">
  <NamedLayer>
    <Name>wifimap_limite</Name>
    <UserStyle>
      <Title>Límite municipal de Bucaramanga</Title>
      <FeatureTypeStyle>
        <!-- Halo claro para que el borde se lea sobre imagen satelital -->
        <Rule>
          <Name>halo</Name>
          <LineSymbolizer>
            <Stroke>
              <CssParameter name="stroke">#ffffff</CssParameter>
              <CssParameter name="stroke-width">6</CssParameter>
              <CssParameter name="stroke-opacity">0.6</CssParameter>
            </Stroke>
          </LineSymbolizer>
        </Rule>
      </FeatureTypeStyle>
      <FeatureTypeStyle>
        <Rule>
          <Name>limite</Name>
          <Title>Límite municipal</Title>
          <LineSymbolizer>
            <Stroke>
              <CssParameter name="stroke">#1e293b</CssParameter>
              <CssParameter name="stroke-width">2.5</CssParameter>
              <CssParameter name="stroke-dasharray">10 4 2 4</CssParameter>
            </Stroke>
          </LineSymbolizer>
        </Rule>
      </FeatureTypeStyle>
    </UserStyle>
  </NamedLayer>
</StyledLayerDescriptor>
