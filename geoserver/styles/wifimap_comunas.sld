<?xml version="1.0" encoding="UTF-8"?>
<!-- WiFiMap Bucaramanga · Comunas (wifimap:ComunasBucaramanga4326) -->
<StyledLayerDescriptor version="1.0.0"
  xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc"
  xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://www.opengis.net/sld http://schemas.opengis.net/sld/1.0.0/StyledLayerDescriptor.xsd">
  <NamedLayer>
    <Name>wifimap_comunas</Name>
    <UserStyle>
      <Title>Comunas de Bucaramanga</Title>
      <FeatureTypeStyle>
        <Rule>
          <Name>comuna</Name>
          <Title>Comuna</Title>
          <PolygonSymbolizer>
            <Fill>
              <CssParameter name="fill">#7c3aed</CssParameter>
              <CssParameter name="fill-opacity">0.07</CssParameter>
            </Fill>
            <Stroke>
              <CssParameter name="stroke">#6d28d9</CssParameter>
              <CssParameter name="stroke-width">1.6</CssParameter>
            </Stroke>
          </PolygonSymbolizer>
        </Rule>
        <!-- Etiquetas: solo a partir de escala 1:60.000 -->
        <Rule>
          <Name>etiqueta</Name>
          <MaxScaleDenominator>60000</MaxScaleDenominator>
          <TextSymbolizer>
            <Label><ogc:PropertyName>nombre_com</ogc:PropertyName></Label>
            <Font>
              <CssParameter name="font-family">Arial</CssParameter>
              <CssParameter name="font-size">12</CssParameter>
              <CssParameter name="font-weight">bold</CssParameter>
            </Font>
            <LabelPlacement><PointPlacement><AnchorPoint><AnchorPointX>0.5</AnchorPointX><AnchorPointY>0.5</AnchorPointY></AnchorPoint></PointPlacement></LabelPlacement>
            <Halo><Radius>2</Radius><Fill><CssParameter name="fill">#ffffff</CssParameter></Fill></Halo>
            <Fill><CssParameter name="fill">#5b21b6</CssParameter></Fill>
            <VendorOption name="maxDisplacement">40</VendorOption>
            <VendorOption name="autoWrap">110</VendorOption>
            <VendorOption name="goodnessOfFit">0.3</VendorOption>
          </TextSymbolizer>
        </Rule>
      </FeatureTypeStyle>
    </UserStyle>
  </NamedLayer>
</StyledLayerDescriptor>
